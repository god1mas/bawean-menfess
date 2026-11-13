import { describe, expect, it } from "vitest";
import { acquireGraphicRenderSlot } from "../../src/lib/graphic-render-slot";

describe("shared graphic render backpressure", () => {
  it("limits preview and save work to two concurrent renders and releases idempotently", () => {
    const preview = acquireGraphicRenderSlot();
    const save = acquireGraphicRenderSlot();
    expect(preview).toBeTypeOf("function");
    expect(save).toBeTypeOf("function");
    expect(acquireGraphicRenderSlot()).toBeNull();
    preview?.();
    preview?.();
    const next = acquireGraphicRenderSlot();
    expect(next).toBeTypeOf("function");
    expect(acquireGraphicRenderSlot()).toBeNull();
    next?.();
    save?.();
  });
});
