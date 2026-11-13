import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/admin-auth", () => ({ getAdminAuthorization: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { menfess: { findUnique: vi.fn() } } }));
vi.mock("@/lib/graphic-render-limit", () => ({ consumeGraphicRenderLimit: vi.fn() }));
vi.mock("@/lib/menfess-photo-service", () => ({ downloadPhoto: vi.fn() }));
vi.mock("@/lib/generated-graphic-service", () => ({
  GraphicConflict: class GraphicConflict extends Error {},
  listSavedGraphics: vi.fn(), saveGeneratedSlides: vi.fn(),
}));
vi.mock("@/lib/instagram-graphic", () => ({
  isGraphicCategory: (value: string) => value === "confess",
  layoutGraphic: vi.fn(), renderGraphicSlide: vi.fn(),
}));

import { POST } from "../../src/app/api/admin/moderation/[id]/graphic/save/route";
import { getAdminAuthorization } from "../../src/lib/admin-auth";
import { prisma } from "../../src/lib/prisma";
import { consumeGraphicRenderLimit } from "../../src/lib/graphic-render-limit";
import { layoutGraphic, renderGraphicSlide, type GraphicLayout } from "../../src/lib/instagram-graphic";
import { saveGeneratedSlides } from "../../src/lib/generated-graphic-service";

const id = randomUUID();
const context = { params: Promise.resolve({ id }) };
const body = {
  draft: "Grafis uji terisolasi", expectedVersion: 1,
  photo: { show: false, scale: 1, horizontal: 0, vertical: 0 },
};
const previousPersistenceFlag = process.env.GENERATED_GRAPHIC_PERSISTENCE_ENABLED;
function request() {
  return new Request(`http://localhost/api/admin/moderation/${id}/graphic/save`, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost" },
    body: JSON.stringify(body),
  });
}

describe("administrator saved-graphic route", () => {
  afterEach(() => {
    if (previousPersistenceFlag === undefined) delete process.env.GENERATED_GRAPHIC_PERSISTENCE_ENABLED;
    else process.env.GENERATED_GRAPHIC_PERSISTENCE_ENABLED = previousPersistenceFlag;
  });
  beforeEach(() => {
    vi.resetAllMocks();
    process.env.GENERATED_GRAPHIC_PERSISTENCE_ENABLED = "true";
    vi.mocked(getAdminAuthorization).mockResolvedValue({ kind: "authorized", user: { id: randomUUID(), name: "Admin" } });
    vi.mocked(prisma.menfess.findUnique).mockResolvedValue({
      status: "APPROVED", version: 1, category: { slug: "confess" }, photo: null,
    } as never);
    vi.mocked(consumeGraphicRenderLimit).mockResolvedValue(true);
    vi.mocked(layoutGraphic).mockResolvedValue({
      category: "confess", slides: [{ lines: [], photo: false, textTop: 380 }], photoPlacement: null,
    });
    vi.mocked(renderGraphicSlide).mockResolvedValue(Buffer.from([137, 80, 78, 71]));
    vi.mocked(saveGeneratedSlides).mockResolvedValue({ batchId: randomUUID(), count: 1, expiresAt: new Date() });
  });

  it("keeps persistent save disabled without explicit server configuration", async () => {
    delete process.env.GENERATED_GRAPHIC_PERSISTENCE_ENABLED;
    expect((await POST(request(), context)).status).toBe(503);
    expect(prisma.menfess.findUnique).not.toHaveBeenCalled();
    expect(saveGeneratedSlides).not.toHaveBeenCalled();
  });

  it("never renders or saves without an administrator session", async () => {
    vi.mocked(getAdminAuthorization).mockResolvedValue({ kind: "unauthenticated" });
    expect((await POST(request(), context)).status).toBe(401);
    expect(renderGraphicSlide).not.toHaveBeenCalled();
    expect(saveGeneratedSlides).not.toHaveBeenCalled();
  });

  it("bounds concurrent save renders and releases the slot after completion", async () => {
    const layout: GraphicLayout = {
      category: "confess", slides: [{ lines: [], photo: false, textTop: 380 }], photoPlacement: null,
    };
    let release!: (value: GraphicLayout) => void;
    const gate = new Promise<GraphicLayout>((resolve) => { release = resolve; });
    vi.mocked(layoutGraphic).mockImplementation(() => gate);
    const first = POST(request(), context);
    const second = POST(request(), context);
    await vi.waitFor(() => expect(layoutGraphic).toHaveBeenCalledTimes(2));
    expect((await POST(request(), context)).status).toBe(429);
    release(layout);
    expect((await first).status).toBe(201);
    expect((await second).status).toBe(201);
    expect((await POST(request(), context)).status).toBe(201);
  });
});
