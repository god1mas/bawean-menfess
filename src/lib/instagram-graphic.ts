import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp, { type OverlayOptions } from "sharp";

export const GRAPHIC_WIDTH = 1080;
export const GRAPHIC_HEIGHT = 1350;
export const GRAPHIC_MAX_SLIDES = 12;

const PANEL = { left: 112, right: 968, top: 354, bottom: 1020 } as const;
const TEXT_LEFT = 130;
const TEXT_WIDTH = 820;
const TEXT_LINE_HEIGHT = 47;
const TEXT_FONT_FILE = path.join(process.cwd(), "src", "assets", "fonts", "PlusJakartaSans-Variable.ttf");
const TEXT_COLOR = "#184E45";

export const graphicTemplates = {
  confess: "confess.png",
  curhat: "curhat.png",
  "ask-bm": "ask-bm.png",
  connect: "connect.png",
  discuss: "discuss.png",
} as const;

export type GraphicCategory = keyof typeof graphicTemplates;
export type GraphicPhotoOptions = {
  show: boolean;
  scale: number;
  horizontal: number;
  vertical: number;
};
export type GraphicLine = { raw: string; display: string };
export type GraphicSlide = {
  lines: GraphicLine[];
  photo: boolean;
  textTop: number;
};
export type GraphicLayout = {
  category: GraphicCategory;
  slides: GraphicSlide[];
  photoPlacement: { left: number; top: number; width: number; height: number } | null;
};

const templateCache = new Map<GraphicCategory, Promise<Buffer>>();

export function isGraphicCategory(value: string): value is GraphicCategory {
  return Object.hasOwn(graphicTemplates, value);
}

export function templatePath(category: GraphicCategory) {
  return path.join(process.cwd(), "public", "templates", "menfess", graphicTemplates[category]);
}

function templateBytes(category: GraphicCategory) {
  let pending = templateCache.get(category);
  if (!pending) {
    pending = readFile(templatePath(category)).catch((error: unknown) => {
      templateCache.delete(category);
      throw error;
    });
    templateCache.set(category, pending);
  }
  return pending;
}

function escapeMarkup(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/'/g, "&apos;").replace(/"/g, "&quot;");
}

async function renderText(text: string, size = 34) {
  return sharp({
    text: {
      text: `<span foreground="${TEXT_COLOR}">${escapeMarkup(text)}</span>`,
      font: `Plus Jakarta Sans ${size}`,
      fontfile: TEXT_FONT_FILE,
      rgba: true,
      dpi: 72,
    },
  }).png().toBuffer({ resolveWithObject: true });
}

async function makeLines(value: string): Promise<GraphicLine[]> {
  const clusters = Array.from(new Intl.Segmenter("id", { granularity: "grapheme" }).segment(value), (item) => item.segment);
  const widths = new Map<string, number>();
  const measure = async (text: string) => {
    if (!text.trim()) return 0;
    const cached = widths.get(text);
    if (cached !== undefined) return cached;
    const { info } = await renderText(text);
    widths.set(text, info.width);
    return info.width;
  };
  const lines: GraphicLine[] = [];
  let cursor = 0;
  while (cursor < clusters.length) {
    const nextBreak = clusters.findIndex((part, index) => index >= cursor && (part === "\n" || part === "\r" || part === "\r\n"));
    const end = nextBreak < 0 ? clusters.length : nextBreak;
    if (cursor === end) {
      const raw = clusters[cursor]!;
      lines.push({ raw, display: "" });
      cursor += 1;
      continue;
    }
    let low = cursor + 1;
    let high = end;
    let best = cursor + 1;
    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      const candidate = clusters.slice(cursor, middle).join("");
      if (await measure(candidate) <= TEXT_WIDTH) {
        best = middle;
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }
    if (best < end) {
      const candidate = clusters.slice(cursor, best);
      const sentenceEnd = candidate.findLastIndex((part, index) =>
        /[.!?…]$/u.test(part) && /\s/u.test(candidate[index + 1] ?? ""));
      if (sentenceEnd >= Math.floor(candidate.length * 0.7)) {
        best = cursor + sentenceEnd + 2;
      } else {
        const lastSpace = candidate.findLastIndex((part) => /\s/u.test(part));
        if (lastSpace >= Math.floor(candidate.length * 0.55)) best = cursor + lastSpace + 1;
      }
    }
    let raw = clusters.slice(cursor, best).join("");
    cursor = best;
    if (cursor === end && nextBreak >= 0) {
      raw += clusters[cursor];
      cursor += 1;
    }
    lines.push({ raw, display: raw.replace(/[\r\n]+$/u, "") });
  }
  return lines;
}

export async function layoutGraphic(input: {
  category: GraphicCategory;
  message: string;
  photo?: Buffer | null;
  photoOptions?: GraphicPhotoOptions;
}): Promise<GraphicLayout> {
  if (!input.message.trim() || input.message.length > 1000) {
    throw new Error("Teks grafis harus berisi 1–1000 karakter.");
  }
  const options = input.photoOptions ?? { show: true, scale: 1, horizontal: 0, vertical: 0 };
  if (options.scale < 0.5 || options.scale > 1 || Math.abs(options.horizontal) > 1 || Math.abs(options.vertical) > 1) {
    throw new Error("Pengaturan foto di luar batas aman.");
  }
  const includePhoto = Boolean(input.photo && options.show);
  let photoPlacement: GraphicLayout["photoPlacement"] = null;
  if (includePhoto && input.photo) {
    if (input.photo.length > 1_048_576) throw new Error("Foto sumber terlalu besar.");
    const meta = await sharp(input.photo, { limitInputPixels: 16_000_000, failOn: "error" }).metadata();
    if (!meta.width || !meta.height || !["jpeg", "png", "webp"].includes(meta.format ?? "")) {
      throw new Error("Foto sumber tidak valid.");
    }
    const maxWidth = Math.round(700 * options.scale);
    const maxHeight = Math.round(380 * options.scale);
    const ratio = Math.min(maxWidth / meta.width, maxHeight / meta.height);
    const width = Math.max(1, Math.round(meta.width * ratio));
    const height = Math.max(1, Math.round(meta.height * ratio));
    const left = Math.max(PANEL.left + 25, Math.min(PANEL.right - width - 25,
      Math.round((GRAPHIC_WIDTH - width) / 2 + options.horizontal * 70)));
    const top = Math.max(PANEL.top + 20, Math.min(PANEL.bottom - 35 - TEXT_LINE_HEIGHT - 25 - height,
      Math.round(PANEL.top + 35 + options.vertical * 35)));
    photoPlacement = { left, top, width, height };
  }

  const lines = await makeLines(input.message);
  const slides: GraphicSlide[] = [];
  let offset = 0;
  while (offset < lines.length) {
    const withPhoto = slides.length === 0 && photoPlacement !== null;
    const baseTextTop = withPhoto && photoPlacement
      ? Math.max(PANEL.top + 24, photoPlacement.top + photoPlacement.height + 25)
      : PANEL.top + 24;
    const available = Math.floor((PANEL.bottom - baseTextTop - 35) / TEXT_LINE_HEIGHT);
    if (available < 1) throw new Error("Area teks tidak cukup untuk foto.");
    const count = Math.min(available, lines.length - offset);
    const textTop = !withPhoto && count <= 5 && count === lines.length - offset
      ? Math.round((PANEL.top + PANEL.bottom - count * TEXT_LINE_HEIGHT) / 2)
      : baseTextTop;
    slides.push({ lines: lines.slice(offset, offset + count), photo: withPhoto, textTop });
    offset += count;
    if (slides.length > GRAPHIC_MAX_SLIDES) throw new Error("Teks membutuhkan terlalu banyak slide.");
  }
  if (slides.flatMap((slide) => slide.lines).map((line) => line.raw).join("") !== input.message) {
    throw new Error("Teks tidak utuh setelah paginasi.");
  }
  return { category: input.category, slides, photoPlacement };
}

export async function renderGraphicSlide(input: {
  layout: GraphicLayout;
  index: number;
  photo?: Buffer | null;
}): Promise<Buffer> {
  const { layout, index } = input;
  const slide = layout.slides[index];
  if (!slide) throw new Error("Nomor slide tidak tersedia.");
  const background = await sharp(await templateBytes(layout.category))
    .resize(GRAPHIC_WIDTH, GRAPHIC_HEIGHT, { fit: "fill" }).png().toBuffer();
  const overlays: OverlayOptions[] = [];
  if (slide.photo && layout.photoPlacement && input.photo) {
    const placement = layout.photoPlacement;
    const photo = await sharp(input.photo, { limitInputPixels: 16_000_000, failOn: "error" })
      .rotate().resize(placement.width, placement.height, { fit: "inside", withoutEnlargement: true })
      .png().toBuffer();
    const rounded = Buffer.from(`<svg width="${placement.width}" height="${placement.height}"><rect width="100%" height="100%" rx="16" fill="white"/></svg>`);
    const masked = await sharp(photo).resize(placement.width, placement.height, { fit: "contain", background: "transparent" })
      .composite([{ input: rounded, blend: "dest-in" }]).png().toBuffer();
    overlays.push({ input: masked, left: placement.left, top: placement.top });
  }
  for (const [lineIndex, line] of slide.lines.entries()) {
    if (!line.display.trim()) continue;
    const { data, info } = await renderText(line.display);
    const top = slide.textTop + lineIndex * TEXT_LINE_HEIGHT;
    if (info.width > TEXT_WIDTH || top + info.height > PANEL.bottom - 30) {
      throw new Error("Teks grafis melewati area aman.");
    }
    overlays.push({ input: data, left: TEXT_LEFT, top });
  }
  if (layout.slides.length > 1) {
    const { data } = await renderText(`${index + 1}/${layout.slides.length}`, 19);
    overlays.push({ input: data, left: 895, top: 985 });
  }
  return sharp(background).composite(overlays).png().toBuffer();
}
