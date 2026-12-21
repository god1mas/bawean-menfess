import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/menfess-photo-service", () => ({ reconcilePhotos: vi.fn() }));
vi.mock("@/lib/generated-graphic-service", () => ({
  reconcileGeneratedGraphics: vi.fn(), generatedGraphicCleanupBacklog: vi.fn(), advanceBulkDelete: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: { $queryRaw: vi.fn(), generatedGraphicJob: { findFirst: vi.fn() } } }));

import { GET } from "../../src/app/api/internal/photo-cleanup/route";
import { reconcilePhotos } from "../../src/lib/menfess-photo-service";
import { generatedGraphicCleanupBacklog, reconcileGeneratedGraphics } from "../../src/lib/generated-graphic-service";
import { prisma } from "../../src/lib/prisma";

const previousSecret = process.env.CRON_SECRET;
const secret = "isolated-test-secret-with-at-least-32-bytes";
function request(authenticated = true) {
  return new Request("http://localhost/api/internal/photo-cleanup", {
    headers: authenticated ? { Authorization: `Bearer ${secret}` } : {},
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  process.env.CRON_SECRET = secret;
  vi.mocked(reconcilePhotos).mockResolvedValue({ removed: 0, failed: 0 });
  vi.mocked(reconcileGeneratedGraphics).mockResolvedValue({ queued: 0, deleted: 0, failed: 0, skipped: 0, processed: 0 });
  vi.mocked(generatedGraphicCleanupBacklog).mockResolvedValue({ eligible: 0, overdue: 0, heldExpired: 0, retrying: 0 });
  vi.mocked(prisma.generatedGraphicJob.findFirst).mockResolvedValue(null);
  vi.mocked(prisma.$queryRaw).mockResolvedValue([{ removed: 0 }]);
});
afterEach(() => {
  if (previousSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = previousSecret;
});

describe("generated PNG scheduled cleanup", () => {
  it("requires a valid cron secret before touching either cleanup service", async () => {
    expect((await GET(request(false))).status).toBe(401);
    expect(reconcilePhotos).not.toHaveBeenCalled();
    expect(reconcileGeneratedGraphics).not.toHaveBeenCalled();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it("drains multiple batches and stops when the backlog is short", async () => {
    vi.mocked(reconcileGeneratedGraphics)
      .mockResolvedValueOnce({ queued: 25, deleted: 25, failed: 0, skipped: 0, processed: 25 })
      .mockResolvedValueOnce({ queued: 25, deleted: 25, failed: 0, skipped: 0, processed: 25 })
      .mockResolvedValueOnce({ queued: 10, deleted: 10, failed: 0, skipped: 0, processed: 10 });
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(reconcileGeneratedGraphics).toHaveBeenCalledTimes(3);
    expect((await response.json()).graphics).toMatchObject({ deleted: 60, processed: 60, passes: 3 });
    expect(prisma.$queryRaw).toHaveBeenCalledOnce();
  });

  it("caps work at four passes and reports overdue non-held assets as failure", async () => {
    vi.mocked(reconcileGeneratedGraphics).mockResolvedValue({ queued: 25, deleted: 25, failed: 0, skipped: 0, processed: 25 });
    vi.mocked(generatedGraphicCleanupBacklog).mockResolvedValue({ eligible: 1, overdue: 1, heldExpired: 2, retrying: 0 });
    const response = await GET(request());
    expect(response.status).toBe(503);
    expect(reconcileGeneratedGraphics).toHaveBeenCalledTimes(4);
    expect((await response.json()).backlog).toMatchObject({ overdue: 1, heldExpired: 2 });
  });

  it("reports a Storage deletion failure without claiming cleanup succeeded", async () => {
    vi.mocked(reconcileGeneratedGraphics).mockResolvedValue({ queued: 0, deleted: 0, failed: 1, skipped: 0, processed: 1 });
    const response = await GET(request());
    expect(response.status).toBe(503);
    expect((await response.json()).graphics.failed).toBe(1);
  });

  it("continues PNG cleanup when photo reconciliation fails", async () => {
    vi.mocked(reconcilePhotos).mockRejectedValue(new Error("isolated photo failure"));
    const response = await GET(request());
    expect(response.status).toBe(503);
    expect(reconcileGeneratedGraphics).toHaveBeenCalledOnce();
    expect((await response.json()).photos).toBeNull();
  });
});
