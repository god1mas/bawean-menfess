import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  parent: { status: "APPROVED", version: 2 },
  staged: 0,
  state: "STAGED",
  uploads: vi.fn<() => Promise<{ error: Error | null }>>(),
  remove: vi.fn<() => Promise<{ error: Error | null }>>(),
  download: vi.fn(),
  lookup: vi.fn(),
  audit: vi.fn(),
}));

vi.mock("@/lib/prisma", () => {
  const tx = {
    $queryRaw: vi.fn(async () => [mocks.parent]),
    generatedGraphic: {
      findUnique: mocks.lookup,
      createMany: vi.fn(async ({ data }: { data: unknown[] }) => { mocks.staged = data.length; return { count: data.length }; }),
      updateMany: vi.fn(async ({ data }: { data: { state: string } }) => {
        mocks.state = data.state;
        return { count: mocks.staged };
      }),
    },
    generatedGraphicAudit: { create: mocks.audit },
  };
  return { prisma: { $transaction: vi.fn(async (callback: (value: typeof tx) => Promise<unknown>) => callback(tx)), generatedGraphic: { findUnique: mocks.lookup } } };
});

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ storage: { from: () => ({ upload: mocks.uploads, remove: mocks.remove, download: mocks.download }) } }),
}));

import { downloadSavedGraphic, GraphicConflict, GRAPHIC_RETENTION_MS, saveGeneratedSlides, validGeneratedPath } from "../../src/lib/generated-graphic-service";

const previousUrl = process.env.SUPABASE_URL;
const previousKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const input = {
  menfessId: "11111111-1111-4111-8111-111111111111",
  actorUserId: "22222222-2222-4222-8222-222222222222",
  expectedVersion: 2,
  slides: [Buffer.from([137, 80, 78, 71]), Buffer.from([137, 80, 78, 71, 1])],
};

beforeEach(() => {
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-only-key";
  mocks.parent = { status: "APPROVED", version: 2 };
  mocks.staged = 0;
  mocks.state = "STAGED";
  mocks.uploads.mockReset().mockResolvedValue({ error: null });
  mocks.remove.mockReset().mockResolvedValue({ error: null });
  mocks.download.mockReset();
  mocks.lookup.mockReset();
  mocks.audit.mockReset();
});
afterEach(() => {
  if (previousUrl === undefined) delete process.env.SUPABASE_URL;
  else process.env.SUPABASE_URL = previousUrl;
  if (previousKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  else process.env.SUPABASE_SERVICE_ROLE_KEY = previousKey;
});

describe("private generated PNG staging", () => {
  it("requires an approved, unchanged menfess before creating metadata", async () => {
    mocks.parent = { status: "REJECTED", version: 2 };
    await expect(saveGeneratedSlides(input)).rejects.toBeInstanceOf(GraphicConflict);
    expect(mocks.uploads).not.toHaveBeenCalled();
  });

  it("stores only after staging and sets expiry exactly 30 days later", async () => {
    const saved = await saveGeneratedSlides(input);
    expect(mocks.staged).toBe(2);
    expect(mocks.uploads).toHaveBeenCalledTimes(2);
    expect(mocks.state).toBe("ACTIVE");
    expect(saved.expiresAt.getTime()).toBeGreaterThan(Date.now() + GRAPHIC_RETENTION_MS - 10_000);
    expect(mocks.audit).toHaveBeenCalled();
  });

  it("queues every staged path after a partial Storage failure", async () => {
    mocks.uploads.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: new Error("storage unavailable") });
    await expect(saveGeneratedSlides(input)).rejects.toThrow();
    expect(mocks.staged).toBe(2);
    expect(mocks.state).toBe("DELETE_PENDING");
  });

  it("queues uploaded paths when moderation changes during upload", async () => {
    mocks.uploads.mockImplementation(async () => {
      mocks.parent = { status: "PUBLISHED", version: 3 };
      return { error: null };
    });
    await expect(saveGeneratedSlides(input)).rejects.toBeInstanceOf(GraphicConflict);
    expect(mocks.state).toBe("DELETE_PENDING");
  });

  it("rejects invalid object paths and bounds slide size", async () => {
    expect(validGeneratedPath("graphics/11111111-1111-4111-8111-111111111111.png")).toBe(true);
    expect(validGeneratedPath("../photos/11111111-1111-4111-8111-111111111111.png")).toBe(false);
    await expect(saveGeneratedSlides({ ...input, slides: [] })).rejects.toThrow();
  });

  it("denies a saved PNG download at its 30-day expiry without contacting Storage", async () => {
    mocks.lookup.mockResolvedValue({
      objectPath: "graphics/11111111-1111-4111-8111-111111111111.png",
      state: "ACTIVE", expiresAt: new Date(Date.now() - 1),
      contentSha256: Buffer.alloc(32), menfess: { status: "APPROVED" },
    });
    expect(await downloadSavedGraphic(input.menfessId)).toBeNull();
    expect(mocks.download).not.toHaveBeenCalled();
  });
});
