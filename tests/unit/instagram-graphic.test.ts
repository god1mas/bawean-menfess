import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  GRAPHIC_HEIGHT, GRAPHIC_WIDTH, layoutGraphic,
  renderGraphicSlide, templatePath,
} from "../../src/lib/instagram-graphic";
import { createPngZip } from "../../src/lib/png-zip";

const hashes = {
  confess: "A78DF56DC5362409B4EEB471BA2929F469FC02BCD01F9E0A7FE16F6FCBAE3369",
  curhat: "638CACABC4F2605A09CA2D56AF6AF20CF1DDA42009B1671F3004A751D6D287F3",
  "ask-bm": "F3BAEB0DAE6DE38B69163782FEB22A818A0D9B5C8B10D69517C68F25E7ECD19B",
  connect: "A0B4CFD4C824CF904D9A87EABD64798CB8A8DB1E10497C5D9BF78E8019F3E47C",
  discuss: "BA7F88D35D987BB8434101B010AB1345B03152EDDC3E9A8ABD9C66CAF19FB53D",
};

describe("official Instagram templates", () => {
  it("preserves all five original PNG files as inactive backups", async () => {
    for (const category of Object.keys(hashes) as Array<keyof typeof hashes>) {
      const bytes = await readFile(path.join("public", "templates", "menfess", `${category}.png`));
      expect(createHash("sha256").update(bytes).digest("hex").toUpperCase()).toBe(hashes[category]);
      const image = await sharp(bytes).metadata();
      expect([image.width, image.height, image.format]).toEqual([1122, 1402, "png"]);
    }
  });

  it("uses the universal source and produces a 1080x1350 PNG", async () => {
    expect(templatePath()).toContain("universal.webp");
    const layout = await layoutGraphic({ message: "Halo anak muda Bawean!" });
    expect(layout.slides).toHaveLength(1);
    expect(layout.fontSize).toBe(64);
    const png = await renderGraphicSlide({ layout, index: 0 });
    const metadata = await sharp(png).metadata();
    expect([metadata.width, metadata.height, metadata.format]).toEqual([GRAPHIC_WIDTH, GRAPHIC_HEIGHT, "png"]);
  }, 30_000);
});

describe("measured graphic pagination", () => {
  it("renders required emoji sequences, keycaps, and mixed whitespace without clipping", async () => {
    const message = "😂 😭 🤣 🥹 🥰 😍 ❤️ 🙏 🫶 🫶🏻 🔥 👍🏻 🇮🇩 👨‍👩‍👧‍👦\n1️⃣ #️⃣  Halo  Bawean";
    const layout = await layoutGraphic({ message });
    expect(layout.slides.flatMap((slide) => slide.lines).map((line) => line.raw).join("")).toBe(message);
    for (let index = 0; index < layout.slides.length; index += 1) {
      const image = await renderGraphicSlide({ layout, index });
      expect((await sharp(image).metadata()).format).toBe("png");
    }
  }, 30_000);

  it("uses a safe marker for unsupported emoji instead of failing the export", async () => {
    const layout = await layoutGraphic({ message: "Simbol 🐲 tetap terlihat" });
    const image = await renderGraphicSlide({ layout, index: 0 });
    expect((await sharp(image).metadata()).width).toBe(GRAPHIC_WIDTH);
  });

  it("retains every original character across slides, including Unicode, newlines, and long words", async () => {
    const message = `Halo 😊 & <Bawean>\n${"terimakasih".repeat(40)}\n\n${"Cerita panjang. ".repeat(25)}`;
    const layout = await layoutGraphic({ message });
    expect(layout.slides.length).toBeGreaterThan(1);
    expect(layout.slides.flatMap((slide) => slide.lines).map((line) => line.raw).join("")).toBe(message);
    for (let index = 0; index < layout.slides.length; index += 1) {
      const png = await renderGraphicSlide({ layout, index });
      expect((await sharp(png).metadata()).height).toBe(GRAPHIC_HEIGHT);
    }
  });

  it("fits portrait, landscape, and square photos inside the panel without repeating them", async () => {
    for (const [width, height] of [[200, 500], [500, 200], [300, 300]] as const) {
      const photo = await sharp({ create: { width, height, channels: 3, background: "#184E45" } }).png().toBuffer();
      const layout = await layoutGraphic({ message: "Cerita dengan foto. ".repeat(35), photo });
      const position = layout.photoPlacement;
      expect(position).not.toBeNull();
      expect(position!.left).toBeGreaterThanOrEqual(152);
      expect(position!.left + position!.width).toBeLessThanOrEqual(928);
      expect(position!.top + position!.height).toBeLessThan(800);
      expect(layout.slides.filter((slide) => slide.photo)).toHaveLength(1);
      await renderGraphicSlide({ layout, index: 0, photo });
    }
  }, 30_000);

  it("rejects invalid drafts and out-of-bounds photo controls", async () => {
    await expect(layoutGraphic({ message: "   " })).rejects.toThrow();
    await expect(layoutGraphic({ message: "x".repeat(1001) })).rejects.toThrow();
    await expect(layoutGraphic({ message: "Valid", photoOptions: { show: true, scale: 5, horizontal: 0, vertical: 0 } })).rejects.toThrow();
  });

  it("renders the same PNG bytes for a preview and later download", async () => {
    const layout = await layoutGraphic({ message: "Apakah ada rekomendasi tempat belajar di Bawean?" });
    const preview = await renderGraphicSlide({ layout, index: 0 });
    const download = await renderGraphicSlide({ layout, index: 0 });
    expect(download.equals(preview)).toBe(true);
  }, 15_000);
});

describe("PNG ZIP export", () => {
  it("writes each slide as a separate named PNG entry", async () => {
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: "green" } }).png().toBuffer();
    const zip = createPngZip([
      { name: "menfess-slide-01.png", bytes: png },
      { name: "menfess-slide-02.png", bytes: png },
    ]);
    const bytes = Buffer.from(await zip.arrayBuffer());
    expect(bytes.readUInt32LE(0)).toBe(0x04034b50);
    expect(bytes.readUInt16LE(bytes.length - 14)).toBe(2);
    expect(bytes.toString("utf8")).toContain("menfess-slide-01.png");
    expect(bytes.toString("utf8")).toContain("menfess-slide-02.png");
  });
});
