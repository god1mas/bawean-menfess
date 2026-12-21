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
const EMOJI_DIR = path.join(process.cwd(), "src", "assets", "emoji", "twemoji");
const TEMPLATE_FILE = path.join(process.cwd(), "public", "templates", "menfess", "universal.webp");
const TEXT_COLOR = "#0F3D2E";
const EMOJI_ASSETS = new Set([
  "1f602", "1f62d", "1f923", "1f979", "1f970", "1f60d", "2764", "1f64f",
  "1faf6", "1faf6-1f3fb", "1f525", "1f44d-1f3fb", "1f1ee-1f1e9",
  "1f468-200d-1f469-200d-1f467-200d-1f466",
  ...Array.from({ length: 10 }, (_, digit) => `${(0x30 + digit).toString(16)}-20e3`),
  "23-20e3", "2a-20e3",
]);
const emojiPattern = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;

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
const cachedEmoji = new Map<string, Promise<Buffer>>();
const cachedEmojiPng = new Map<string, Promise<Buffer>>();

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

function graphemes(value: string) {
  return Array.from(new Intl.Segmenter("id", { granularity: "grapheme" }).segment(value), (item) => item.segment);
}

function emojiKey(cluster: string) {
  return Array.from(cluster).map((point) => point.codePointAt(0)!)
    .filter((point) => point !== 0xfe0e && point !== 0xfe0f)
    .map((point) => point.toString(16)).join("-");
}

function emojiBytes(key: string) {
  let bytes = cachedEmoji.get(key);
  if (!bytes) {
    bytes = readFile(path.join(EMOJI_DIR, `${key}.svg`));
    cachedEmoji.set(key, bytes);
  }
  return bytes;
}

function emojiPng(key: string, size: number) {
  const cacheKey = `${key}:${size}`;
  let png = cachedEmojiPng.get(cacheKey);
  if (!png) {
    png = emojiBytes(key).then((bytes) => sharp(bytes).resize(size, size).png().toBuffer());
    cachedEmojiPng.set(cacheKey, png);
  }
  return png;
}

async function renderInline(text: string, size: number) {
  const clusters = graphemes(text);
  if (!clusters.some((cluster) => emojiPattern.test(cluster))) return renderText(text, size);

  const parts: Array<{ kind: "text" | "space" | "emoji"; value: string }> = [];
  for (const cluster of clusters) {
    const kind = emojiPattern.test(cluster) ? "emoji" : /^\s+$/u.test(cluster) ? "space" : "text";
    const previous = parts.at(-1);
    if (previous && previous.kind === kind && kind !== "emoji") previous.value += cluster;
    else parts.push({ kind, value: cluster });
  }

  const anchor = await renderText("A", size);
  const emojiSize = Math.round(size * 0.95);
  const segments: Array<{ data?: Buffer; width: number; height: number }> = [];
  for (const part of parts) {
    if (part.kind === "space") {
      const pair = await renderText(`A${part.value}A`, size);
      segments.push({ width: Math.max(0, pair.info.width - 2 * anchor.info.width), height: 0 });
    } else if (part.kind === "text") {
      const rendered = await renderText(part.value, size);
      segments.push({ data: rendered.data, width: rendered.info.width, height: rendered.info.height });
    } else {
      const key = emojiKey(part.value);
      const data = EMOJI_ASSETS.has(key)
        ? await emojiPng(key, emojiSize)
        : await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72" viewBox="0 0 72 72"><circle cx="36" cy="36" r="32" fill="#0F3D2E"/><text x="36" y="52" font-family="sans-serif" font-size="48" text-anchor="middle" fill="white">?</text></svg>'))
          .resize(emojiSize, emojiSize).png().toBuffer();
      segments.push({ data, width: emojiSize, height: emojiSize });
    }
  }
  const width = segments.reduce((total, segment) => total + segment.width, 0);
  const height = Math.max(anchor.info.height, ...segments.map((segment) => segment.height));
  const overlays: OverlayOptions[] = [];
  let left = 0;
  for (const segment of segments) {
    if (segment.data) overlays.push({ input: segment.data, left, top: Math.round((height - segment.height) / 2) });
    left += segment.width;
  }
  return sharp({ create: { width: Math.max(1, width), height, channels: 4, background: "transparent" } })
    .composite(overlays).png().toBuffer({ resolveWithObject: true });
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
    const { info } = await renderInline(text, size);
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
    const { data, info } = await renderInline(line.display, layout.fontSize);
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
