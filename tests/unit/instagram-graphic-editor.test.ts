import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { InstagramGraphicEditor } from "../../src/components/admin/instagram-graphic-editor";

describe("administrator graphic editor", () => {
  it("uses a separate editable draft and exposes accessible preview controls", () => {
    const original = "Pesan asli dari pengirim.";
    const markup = renderToStaticMarkup(createElement(InstagramGraphicEditor, {
      id: "11111111-1111-4111-8111-111111111111",
      version: 0,
      message: original,
      category: "Confess",
      status: "PENDING",
      hasPhoto: true,
      persistenceEnabled: false,
      onClose: () => undefined,
    }));
    expect(markup).toContain("<dialog");
    expect(markup).toContain('aria-labelledby="graphic-editor-title"');
    expect(markup).toContain(original);
    expect(markup).toContain("Kembalikan teks asli");
    expect(markup).toContain("Sertakan foto pada slide pertama");
    expect(markup).toContain("Generate Post");
    expect(markup).toContain("hanya untuk kiriman berstatus Disetujui");
  });
});
