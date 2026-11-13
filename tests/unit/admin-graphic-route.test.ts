import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/admin-auth", () => ({ getAdminAuthorization: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { menfess: { findUnique: vi.fn() } } }));
vi.mock("@/lib/menfess-photo-service", () => ({ downloadPhoto: vi.fn() }));
vi.mock("@/lib/graphic-render-limit", () => ({ consumeGraphicRenderLimit: vi.fn() }));
vi.mock("@/lib/instagram-graphic", () => ({
  isGraphicCategory: (value: string) => value === "confess",
  layoutGraphic: vi.fn(),
  renderGraphicSlide: vi.fn(),
}));

import { POST } from "../../src/app/api/admin/moderation/[id]/graphic/route";
import { getAdminAuthorization } from "../../src/lib/admin-auth";
import { prisma } from "../../src/lib/prisma";
import { downloadPhoto } from "../../src/lib/menfess-photo-service";
import { consumeGraphicRenderLimit } from "../../src/lib/graphic-render-limit";
import { layoutGraphic, renderGraphicSlide, type GraphicLayout } from "../../src/lib/instagram-graphic";

const id = randomUUID();
const context = { params: Promise.resolve({ id }) };
const payload = {
  draft: "Pesan untuk grafis",
  expectedVersion: 1,
  slideIndex: 0,
  mode: "preview",
  photo: { show: true, scale: 1, horizontal: 0, vertical: 0 },
};

function request(value: object = payload, origin = "http://localhost") {
  return new Request(`http://localhost/api/admin/moderation/${id}/graphic`, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify(value),
  });
}

describe("administrator graphic route", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getAdminAuthorization).mockResolvedValue({ kind: "authorized", user: { id: randomUUID(), name: "Admin" } });
    vi.mocked(prisma.menfess.findUnique).mockResolvedValue({
      status: "APPROVED", version: 1, category: { slug: "confess" }, photo: null,
    } as never);
    vi.mocked(layoutGraphic).mockResolvedValue({
      category: "confess", slides: [{ lines: [], photo: false, textTop: 380 }], photoPlacement: null,
    });
    vi.mocked(renderGraphicSlide).mockResolvedValue(Buffer.from([137, 80, 78, 71]));
    vi.mocked(consumeGraphicRenderLimit).mockResolvedValue(true);
  });

  it("authorizes before reading submission or source photo", async () => {
    vi.mocked(getAdminAuthorization).mockResolvedValueOnce({ kind: "unauthenticated" });
    expect((await POST(request(), context)).status).toBe(401);
    vi.mocked(getAdminAuthorization).mockResolvedValueOnce({ kind: "forbidden" });
    expect((await POST(request(), context)).status).toBe(403);
    expect(prisma.menfess.findUnique).not.toHaveBeenCalled();
    expect(downloadPhoto).not.toHaveBeenCalled();
  });

  it("rejects cross-origin requests, malformed input, and stale versions", async () => {
    expect((await POST(request(payload, "https://evil.example"), context)).status).toBe(403);
    expect((await POST(request({ ...payload, draft: "" }), context)).status).toBe(400);
    expect((await POST(request({ ...payload, expectedVersion: 4 }), context)).status).toBe(409);
    expect(renderGraphicSlide).not.toHaveBeenCalled();
  });

  it("allows preview before approval but download only after approval", async () => {
    vi.mocked(prisma.menfess.findUnique).mockResolvedValue({
      status: "PENDING", version: 1, category: { slug: "confess" }, photo: null,
    } as never);
    const preview = await POST(request(), context);
    expect(preview.status).toBe(200);
    expect(preview.headers.get("x-graphic-slide-count")).toBe("1");
    expect(preview.headers.get("cache-control")).toContain("no-store");
    expect((await POST(request({ ...payload, mode: "download" }), context)).status).toBe(409);
  });

  it("fails closed when an attached private photo is missing", async () => {
    vi.mocked(prisma.menfess.findUnique).mockResolvedValue({
      status: "APPROVED", version: 1, category: { slug: "confess" }, photo: { state: "ATTACHED" },
    } as never);
    vi.mocked(downloadPhoto).mockResolvedValue(null);
    const response = await POST(request(), context);
    expect(response.status).toBe(409);
    expect(layoutGraphic).not.toHaveBeenCalled();
  });

  it("denies render when the shared PostgreSQL limiter rejects the request", async () => {
    vi.mocked(consumeGraphicRenderLimit).mockResolvedValue(false);
    expect((await POST(request(), context)).status).toBe(429);
    expect(renderGraphicSlide).not.toHaveBeenCalled();
  });

  it("applies per-instance backpressure without leaving a stuck render slot", async () => {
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
    expect((await first).status).toBe(200);
    expect((await second).status).toBe(200);
    expect((await POST(request(), context)).status).toBe(200);
  });
});
