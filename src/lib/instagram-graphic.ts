import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp, { type OverlayOptions } from "sharp";

export const GRAPHIC_WIDTH = 1080;
export const GRAPHIC_HEIGHT = 1350;
export const GRAPHIC_MAX_SLIDES = 12;

// Safe interior of the message panel after proportionally containing the
// 1086 × 1448 template on a 1080 × 1350 canvas. The quote ornaments are outside it.
const PANEL = { left: 152, right: 928, top: 444, bottom: 1007 } as const;
const TEXT_WIDTH = PANEL.right - PANEL.left;
const FONT_FILE = path.join(process.cwd(), "src", "assets", "fonts", "Poppins-Regular.ttf");
const TEMPLATE_FILE = path.join(process.cwd(), "public", "templates", "menfess", "universal.webp");
const TEXT_COLOR = "#0F3D2E";

export type GraphicPhotoOptions = { show: boolean; scale: number; horizontal: number; vertical: number };
export type GraphicLine = { raw: string; display: string };
export type GraphicSlide = { lines: GraphicLine[]; photo: boolean; textTop: number };
export type GraphicLayout = {
  slides: GraphicSlide[];
  fontSize: number;
  lineHeight: number;
  centerShortText: boolean;
  photoPlacement: { left: number; top: number; width: number; height: number } | null;
};

let cachedTemplate: Promise<Buffer> | undefined;

export function templatePath() { return TEMPLATE_FILE; }

function templateBytes() {
  cachedTemplate ??= readFile(TEMPLATE_FILE).catch((error: unknown) => {
    cachedTemplate = undefined;
    throw error;
  });
  return cachedTemplate;
}

function escapeMarkup(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/'/g, "&apos;").replace(/"/g, "&quot;");
}

async function renderText(text: string, size: number) {
  return sharp({ text: {
    text: `<span foreground="${TEXT_COLOR}">${escapeMarkup(text)}</span>`,
    font: `Poppins ${size}`, fontfile: FONT_FILE, rgba: true, dpi: 72,
  } }).png().toBuffer({ resolveWithObject: true });
}

function initialFontSize(length: number) {
  if (length <= 50) return 64;
  if (length <= 100) return 56;
  if (length <= 200) return 48;
  if (length <= 350) return 42;
  if (length <= 500) return 36;
  if (length <= 750) return 32;
  return 28;
}

async function makeLines(value: string, size: number): Promise<GraphicLine[]> {
  const clusters = Array.from(new Intl.Segmenter("id", { granularity: "grapheme" }).segment(value), (item) => item.segment);
  const widths = new Map<string, number>();
  const measure = async (text: string) => {
    if (!text.trim()) return 0;
    const cached = widths.get(text);
    if (cached !== undefined) return cached;
    const { info } = await renderText(text, size);
    widths.set(text, info.width);
    return info.width;
  };
  const lines: GraphicLine[] = [];
  let cursor = 0;
  while (cursor < clusters.length) {
    const nextBreak = clusters.findIndex((part, index) => index >= cursor && (part === "\n" || part === "\r" || part === "\r\n"));
    const end = nextBreak < 0 ? clusters.length : nextBreak;
    if (cursor === end) {
      lines.push({ raw: clusters[cursor]!, display: "" });
      cursor += 1;
      continue;
    }
    let low = cursor + 1;
    let high = end;
    let best = cursor + 1;
    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      if (await measure(clusters.slice(cursor, middle).join("")) <= TEXT_WIDTH) {
        best = middle;
        low = middle + 1;
      } else high = middle - 1;
    }
    if (best < end) {
      const candidate = clusters.slice(cursor, best);
      const lastSpace = candidate.findLastIndex((part) => /\s/u.test(part));
      if (lastSpace >= Math.floor(candidate.length * 0.55)) best = cursor + lastSpace + 1;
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
  message: string;
  photo?: Buffer | null;
  photoOptions?: GraphicPhotoOptions;
}): Promise<GraphicLayout> {
  if (!input.message.trim() || input.message.length > 1000) throw new Error("Teks grafis harus berisi 1–1000 karakter.");
  const options = input.photoOptions ?? { show: true, scale: 1, horizontal: 0, vertical: 0 };
  if (options.scale < 0.5 || options.scale > 1 || Math.abs(options.horizontal) > 1 || Math.abs(options.vertical) > 1) {
    throw new Error("Pengaturan foto di luar batas aman.");
  }
  const fontSize = initialFontSize(input.message.length);
  const lineHeight = Math.round(fontSize * 1.5);
  let photoPlacement: GraphicLayout["photoPlacement"] = null;
  if (input.photo && options.show) {
    if (input.photo.length > 1_048_576) throw new Error("Foto sumber terlalu besar.");
    const meta = await sharp(input.photo, { limitInputPixels: 16_000_000, failOn: "error" }).metadata();
    if (!meta.width || !meta.height || !["jpeg", "png", "webp"].includes(meta.format ?? "")) throw new Error("Foto sumber tidak valid.");
    const ratio = Math.min(Math.round(650 * options.scale) / meta.width, Math.round(285 * options.scale) / meta.height);
    const width = Math.max(1, Math.round(meta.width * ratio));
    const height = Math.max(1, Math.round(meta.height * ratio));
    const left = Math.max(PANEL.left, Math.min(PANEL.right - width, Math.round((GRAPHIC_WIDTH - width) / 2 + options.horizontal * 60)));
    const top = Math.max(PANEL.top, Math.min(PANEL.bottom - height - lineHeight - 20, Math.round(PANEL.top + 10 + options.vertical * 25)));
    photoPlacement = { left, top, width, height };
  }

  const lines = await makeLines(input.message, fontSize);
  const slides: GraphicSlide[] = [];
  let offset = 0;
  while (offset < lines.length) {
    const withPhoto = slides.length === 0 && photoPlacement !== null;
    const areaTop = withPhoto && photoPlacement ? photoPlacement.top + photoPlacement.height + 20 : PANEL.top;
    const available = Math.floor((PANEL.bottom - areaTop) / lineHeight);
    if (available < 1) throw new Error("Area teks tidak cukup untuk foto.");
    const count = Math.min(available, lines.length - offset);
    slides.push({ lines: lines.slice(offset, offset + count), photo: withPhoto,
      textTop: Math.round((areaTop + PANEL.bottom - count * lineHeight) / 2) });
    offset += count;
    if (slides.length > GRAPHIC_MAX_SLIDES) throw new Error("Teks membutuhkan terlalu banyak slide.");
  }
  if (slides.flatMap((slide) => slide.lines).map((line) => line.raw).join("") !== input.message) {
    throw new Error("Teks tidak utuh setelah paginasi.");
  }
  return { slides, fontSize, lineHeight, centerShortText: input.message.length <= 100, photoPlacement };
}

export async function renderGraphicSlide(input: { layout: GraphicLayout; index: number; photo?: Buffer | null }): Promise<Buffer> {
  const { layout, index } = input;
  const slide = layout.slides[index];
  if (!slide) throw new Error("Nomor slide tidak tersedia.");
  const background = await sharp(await templateBytes())
    .resize(GRAPHIC_WIDTH, GRAPHIC_HEIGHT, { fit: "contain", background: "#f7f2e9" }).png().toBuffer();
  const overlays: OverlayOptions[] = [];
  if (slide.photo && layout.photoPlacement && input.photo) {
    const placement = layout.photoPlacement;
    const photo = await sharp(input.photo, { limitInputPixels: 16_000_000, failOn: "error" })
      .rotate().resize(placement.width, placement.height, { fit: "inside", withoutEnlargement: true }).png().toBuffer();
    const rounded = Buffer.from(`<svg width="${placement.width}" height="${placement.height}"><rect width="100%" height="100%" rx="16" fill="white"/></svg>`);
    const masked = await sharp(photo).resize(placement.width, placement.height, { fit: "contain", background: "transparent" })
      .composite([{ input: rounded, blend: "dest-in" }]).png().toBuffer();
    overlays.push({ input: masked, left: placement.left, top: placement.top });
  }
  for (const [lineIndex, line] of slide.lines.entries()) {
    if (!line.display.trim()) continue;
    const { data, info } = await renderText(line.display, layout.fontSize);
    const left = layout.centerShortText ? Math.round((GRAPHIC_WIDTH - info.width) / 2) : PANEL.left;
    const top = slide.textTop + lineIndex * layout.lineHeight;
    if (info.width > TEXT_WIDTH || left < PANEL.left || left + info.width > PANEL.right ||
      top < PANEL.top || top + info.height > PANEL.bottom) throw new Error("Teks grafis melewati area aman.");
    overlays.push({ input: data, left, top });
  }
  if (layout.slides.length > 1) {
    const { data, info } = await renderText(`${index + 1}/${layout.slides.length}`, 19);
    overlays.push({ input: data, left: Math.round((GRAPHIC_WIDTH - info.width) / 2), top: 1030 });
  }
  return sharp(background).composite(overlays).png().toBuffer();
}
