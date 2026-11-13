import { randomBytes, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { createAdminModerationRepository } from "../../src/lib/admin-moderation";
const storageMock = vi.hoisted(() => ({ remove: vi.fn(), buckets: [] as string[] }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ storage: { from: (bucket: string) => {
    storageMock.buckets.push(bucket);
    return { remove: storageMock.remove };
  } } }),
}));
import { advanceBulkDelete, generatedGraphicCleanupBacklog, reconcileGeneratedGraphics, startBulkDelete } from "../../src/lib/generated-graphic-service";

const databaseName = "bawean_d1_test";
function isolatedUrl(name: "POSTGRES_TEST_OWNER_URL" | "DATABASE_URL") {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required.`);
  const parsed = new URL(value);
  if (!["127.0.0.1", "localhost", "::1"].includes(parsed.hostname) ||
      parsed.pathname !== `/${databaseName}`) throw new Error("Disposable PostgreSQL 17 required.");
  return value;
}
function client(url: string) {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: 6, ssl: false }, { schema: "app_private" }) });
}

describe("generated PNG migration on disposable PostgreSQL 17", () => {
  const oldStorageUrl = process.env.SUPABASE_URL;
  const oldStorageKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  beforeAll(() => {
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "isolated-test-only-key";
    storageMock.remove.mockResolvedValue({ error: null });
  });
  const owner = client(isolatedUrl("POSTGRES_TEST_OWNER_URL"));
  const runtime = client(isolatedUrl("DATABASE_URL"));
  afterAll(async () => {
    if (oldStorageUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = oldStorageUrl;
    if (oldStorageKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = oldStorageKey;
    await Promise.all([owner.$disconnect(), runtime.$disconnect()]);
  });

  async function fixture(ageDays = 0) {
    const category = await owner.category.findFirstOrThrow({ where: { slug: "confess" } });
    const user = await owner.user.create({ data: {
      name: "Isolated PNG Test", email: `png-${randomUUID()}@example.invalid`, role: "admin",
    } });
    const menfess = await owner.menfess.create({ data: {
      categoryId: category.id, message: `Isolated PNG test ${randomUUID()}`,
      trackingCodeDigest: randomBytes(32), trackingCodeKeyVersion: 1,
      trackingUrlDigest: randomBytes(32), trackingUrlKeyVersion: 1,
    } });
    const createdAt = new Date(Date.now() - ageDays * 86_400_000);
    const graphicId = randomUUID();
    await (ageDays ? owner : runtime).generatedGraphic.createMany({ data: [{
      id: graphicId,
      menfessId: menfess.id, creatorUserId: user.id,
      batchId: randomUUID(), slideIndex: 0,
      objectPath: `graphics/${randomUUID()}.png`, byteSize: 100,
      contentSha256: randomBytes(32), state: "STAGED", createdAt,
      expiresAt: new Date(createdAt.getTime() + 30 * 86_400_000),
    }] });
    const graphic = await runtime.generatedGraphic.findUniqueOrThrow({ where: { id: graphicId } });
    return { user, menfess, graphic };
  }

  it("grants no direct DELETE, TRUNCATE, audit mutation, or render-counter CRUD", async () => {
    const { graphic } = await fixture();
    await expect(runtime.$executeRaw`DELETE FROM app_private.generated_graphic WHERE id = ${graphic.id}::uuid`).rejects.toThrow();
    await expect(runtime.$executeRaw`TRUNCATE app_private.generated_graphic`).rejects.toThrow();
    await expect(runtime.$executeRaw`DELETE FROM app_private.generated_graphic_audit`).rejects.toThrow();
    await expect(runtime.$executeRaw`INSERT INTO app_private.graphic_render_bucket (user_id, window_started_at, request_count, expires_at)
      VALUES (${randomUUID()}::uuid, now(), 1, now() + INTERVAL '1 minute')`).rejects.toThrow();
  });

  it("enforces a shared atomic 60/minute render quota under concurrent calls", async () => {
    const { user } = await fixture();
    const results = await Promise.all(Array.from({ length: 61 }, () =>
      runtime.$queryRaw<Array<{ allowed: boolean }>>`
        SELECT app_private.consume_graphic_render_limit(${user.id}::uuid) AS allowed
      `));
    expect(results.flat().filter((result) => result.allowed)).toHaveLength(60);
    expect(results.flat().filter((result) => !result.allowed)).toHaveLength(1);
  });

  it("blocks cleanup under legal hold, requeues expired PNG on release, and preserves source data", async () => {
    const { menfess, graphic } = await fixture(31);
    await runtime.generatedGraphic.updateMany({ where: { id: graphic.id }, data: { state: "ACTIVE" } });
    await owner.$queryRaw`SELECT app_private.set_menfess_legal_hold(${menfess.id}::uuid, 'disposable test hold')::text`;
    const [held] = await runtime.$queryRaw<Array<{ queued: number }>>`
      SELECT app_private.queue_expired_graphics(100) AS queued
    `;
    expect(held?.queued).toBe(0);
    expect((await runtime.generatedGraphic.findUniqueOrThrow({ where: { id: graphic.id } })).state).toBe("ACTIVE");
    await owner.$queryRaw`SELECT app_private.release_menfess_legal_hold(${menfess.id}::uuid)::text`;
    expect((await runtime.generatedGraphic.findUniqueOrThrow({ where: { id: graphic.id } })).state).toBe("DELETE_PENDING");
    expect(await owner.menfess.findUnique({ where: { id: menfess.id } })).not.toBeNull();
  });

  it("queues at day 27, leaves younger assets alone, and queues held assets on release", async () => {
    const young = await fixture(26);
    const due = await fixture(28);
    const held = await fixture(28);
    for (const row of [young, due, held]) {
      await runtime.generatedGraphic.updateMany({ where: { id: row.graphic.id }, data: { state: "ACTIVE" } });
    }
    await owner.$queryRaw`SELECT app_private.set_menfess_legal_hold(${held.menfess.id}::uuid, 'isolated test hold')::text`;
    await runtime.$queryRaw`SELECT app_private.queue_expired_graphics(100) AS queued`;
    expect((await runtime.generatedGraphic.findUniqueOrThrow({ where: { id: young.graphic.id } })).state).toBe("ACTIVE");
    expect((await runtime.generatedGraphic.findUniqueOrThrow({ where: { id: due.graphic.id } })).state).toBe("DELETE_PENDING");
    expect((await runtime.generatedGraphic.findUniqueOrThrow({ where: { id: held.graphic.id } })).state).toBe("ACTIVE");
    await owner.$queryRaw`SELECT app_private.release_menfess_legal_hold(${held.menfess.id}::uuid)::text`;
    expect((await runtime.generatedGraphic.findUniqueOrThrow({ where: { id: held.graphic.id } })).state).toBe("DELETE_PENDING");
  });

  it("reports eligible, overdue, and held backlogs through the restricted runtime role", async () => {
    const due = await fixture(28);
    const overdue = await fixture(31);
    const held = await fixture(31);
    for (const row of [due, overdue, held]) {
      await runtime.generatedGraphic.updateMany({ where: { id: row.graphic.id }, data: { state: "ACTIVE" } });
    }
    await owner.$queryRaw`SELECT app_private.set_menfess_legal_hold(${held.menfess.id}::uuid, 'isolated backlog hold')::text`;
    const backlog = await generatedGraphicCleanupBacklog(runtime);
    expect(backlog.eligible).toBeGreaterThanOrEqual(2);
    expect(backlog.overdue).toBeGreaterThanOrEqual(1);
    expect(backlog.heldExpired).toBeGreaterThanOrEqual(1);
  });

  it("queues a saved PNG on rejection and serializes deletion against a new legal hold", async () => {
    const { user, menfess, graphic } = await fixture();
    await runtime.generatedGraphic.updateMany({ where: { id: graphic.id }, data: { state: "ACTIVE" } });
    const moderation = createAdminModerationRepository(runtime);
    await moderation.moderate({ id: menfess.id, actorUserId: user.id,
      action: "REJECT", expectedVersion: 0, reason: "Disposable test rejection." });
    expect((await runtime.generatedGraphic.findUniqueOrThrow({ where: { id: graphic.id } })).state).toBe("DELETE_PENDING");
    await runtime.generatedGraphic.updateMany({ where: { id: graphic.id }, data: { state: "CLEANING" } });
    await expect(owner.$queryRaw`
      SELECT app_private.set_menfess_legal_hold(${menfess.id}::uuid, 'test hold')::text
    `).rejects.toThrow();
    expect((await owner.menfess.findUniqueOrThrow({ where: { id: menfess.id } })).legalHoldAt).toBeNull();
    await runtime.generatedGraphic.updateMany({ where: { id: graphic.id }, data: { state: "DELETE_PENDING" } });
    await owner.$queryRaw`SELECT app_private.set_menfess_legal_hold(${menfess.id}::uuid, 'test hold')::text`;
    expect((await runtime.generatedGraphic.findUniqueOrThrow({ where: { id: graphic.id } })).state).toBe("ACTIVE");
  });

  it("ordinary menfess retention waits for physical PNG deletion metadata", async () => {
    const { menfess, graphic } = await fixture();
    await owner.menfess.update({ where: { id: menfess.id }, data: {
      submittedAt: new Date(Date.now() - 91 * 86_400_000),
    } });
    await owner.$queryRaw`SELECT * FROM app_private.run_retention_cleanup(500)`;
    expect(await owner.menfess.findUnique({ where: { id: menfess.id } })).not.toBeNull();
    await runtime.generatedGraphic.updateMany({ where: { id: graphic.id }, data: { state: "CLEANING" } });
    await runtime.generatedGraphic.updateMany({ where: { id: graphic.id }, data: { state: "DELETED", deletedAt: new Date() } });
    await owner.$queryRaw`SELECT * FROM app_private.run_retention_cleanup(500)`;
    expect(await owner.menfess.findUnique({ where: { id: menfess.id } })).toBeNull();
  });

  it("snapshots eligible PNGs without including held assets and leaves source rows intact", async () => {
    const { user, menfess, graphic } = await fixture();
    await runtime.generatedGraphic.updateMany({ where: { id: graphic.id }, data: { state: "ACTIVE" } });
    const job = await startBulkDelete(user.id, runtime);
    expect(job.candidates).toBeGreaterThanOrEqual(1);
    const assigned = await runtime.generatedGraphic.findUniqueOrThrow({ where: { id: graphic.id } });
    expect(assigned.jobId).toBe(job.jobId);
    expect(assigned.state).toBe("DELETE_PENDING");
    expect(await owner.menfess.findUnique({ where: { id: menfess.id } })).not.toBeNull();
    const [audit] = await owner.$queryRaw<Array<{ action: string }>>`
      SELECT action FROM app_private.generated_graphic_audit
      WHERE job_id = ${job.jobId}::uuid ORDER BY created_at ASC LIMIT 1
    `;
    expect(audit?.action).toBe("BULK_STARTED");
    await owner.generatedGraphic.updateMany({ where: { jobId: job.jobId, state: "DELETE_PENDING" }, data: { state: "CLEANING" } });
    await owner.generatedGraphic.updateMany({ where: { jobId: job.jobId, state: "CLEANING" }, data: { state: "DELETED", deletedAt: new Date() } });
    await owner.generatedGraphicJob.update({ where: { id: job.jobId }, data: { completedAt: new Date() } });
  });

  it("retries a failed Storage removal without losing metadata or deleting the menfess", async () => {
    const { user, menfess, graphic } = await fixture();
    const photo = await owner.menfessPhoto.create({ data: {
      menfessId: menfess.id, objectPath: `photos/${randomUUID()}.png`,
      contentType: "image/png", byteSize: 4, contentSha256: randomBytes(32), state: "ATTACHED",
    } });
    await runtime.generatedGraphic.updateMany({ where: { id: graphic.id }, data: { state: "ACTIVE" } });
    const job = await startBulkDelete(user.id, runtime);
    storageMock.remove.mockReset()
      .mockResolvedValueOnce({ error: new Error("isolated Storage outage") })
      .mockResolvedValue({ error: null });
    const first = await advanceBulkDelete(job.jobId, user.id, runtime);
    expect(first?.failed).toBeGreaterThanOrEqual(1);
    expect(await owner.menfess.findUnique({ where: { id: menfess.id } })).not.toBeNull();
    await owner.generatedGraphic.updateMany({
      where: { jobId: job.jobId, state: "DELETE_PENDING" },
      data: { lastErrorAt: new Date(Date.now() - 6 * 60_000) },
    });
    const retried = await advanceBulkDelete(job.jobId, user.id, runtime);
    expect(retried?.failed).toBe(0);
    expect(retried?.deleted).toBe(job.candidates);
    expect(await owner.menfess.findUnique({ where: { id: menfess.id } })).not.toBeNull();
    expect(await owner.menfessPhoto.findUnique({ where: { id: photo.id } })).not.toBeNull();
    expect(storageMock.buckets.length).toBeGreaterThan(0);
    expect(storageMock.buckets.every((bucket) => bucket === "menfess-generated")).toBe(true);
    const audit = await owner.generatedGraphicAudit.findMany({ where: { jobId: job.jobId }, select: { action: true } });
    expect(audit.some((entry) => entry.action === "DELETE_FAILED")).toBe(true);
    expect(audit.some((entry) => entry.action === "DELETED")).toBe(true);
  });

  it("does not let a stale cleanup worker overwrite a newer claim or emit a false failure", async () => {
    const { user, menfess, graphic } = await fixture();
    const job = await owner.generatedGraphicJob.create({ data: { actorUserId: user.id, snapshotAt: new Date() } });
    await runtime.generatedGraphic.updateMany({ where: { id: graphic.id }, data: { state: "DELETE_PENDING", jobId: job.id } });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    storageMock.remove.mockReset()
      .mockImplementationOnce(async () => { await gate; return { error: null }; })
      .mockResolvedValue({ error: null });

    const first = reconcileGeneratedGraphics(1, job.id, user.id, runtime);
    await vi.waitFor(() => expect(storageMock.remove).toHaveBeenCalledTimes(1));
    await owner.generatedGraphic.updateMany({ where: { id: graphic.id, state: "CLEANING" },
      data: { updatedAt: new Date(Date.now() - 16 * 60_000) } });
    const second = await reconcileGeneratedGraphics(1, job.id, user.id, runtime);
    release();
    const superseded = await first;
    expect(second.deleted).toBe(1);
    expect(superseded).toMatchObject({ failed: 0, skipped: 1 });
    expect((await runtime.generatedGraphic.findUniqueOrThrow({ where: { id: graphic.id } })).state).toBe("DELETED");
    expect(await owner.menfess.findUnique({ where: { id: menfess.id } })).not.toBeNull();
    expect(await owner.generatedGraphicAudit.count({ where: { assetId: graphic.id, action: "DELETE_FAILED" } })).toBe(0);
    await owner.generatedGraphicJob.update({ where: { id: job.id }, data: { completedAt: new Date() } });
  });

  it("reconciles a missing generated object without touching sender photos or the menfess", async () => {
    const { user, menfess, graphic } = await fixture();
    const sourcePhoto = await owner.menfessPhoto.create({ data: {
      menfessId: menfess.id, objectPath: `photos/${randomUUID()}.png`,
      contentType: "image/png", byteSize: 4, contentSha256: randomBytes(32), state: "ATTACHED",
    } });
    const job = await owner.generatedGraphicJob.create({ data: { actorUserId: user.id, snapshotAt: new Date() } });
    await runtime.generatedGraphic.updateMany({ where: { id: graphic.id }, data: { state: "DELETE_PENDING", jobId: job.id } });
    // Supabase Storage may return an empty deleted-object list for an already
    // absent path. This mock verifies the service's idempotent handling only;
    // the real API response still needs an isolated Storage test.
    storageMock.remove.mockReset().mockResolvedValue({ data: [], error: null });
    const result = await reconcileGeneratedGraphics(1, job.id, user.id, runtime);
    expect(result.deleted).toBe(1);
    expect((await owner.generatedGraphic.findUniqueOrThrow({ where: { id: graphic.id } })).state).toBe("DELETED");
    expect(await owner.menfessPhoto.findUnique({ where: { id: sourcePhoto.id } })).not.toBeNull();
    expect(await owner.menfess.findUnique({ where: { id: menfess.id } })).not.toBeNull();
    expect(storageMock.buckets.at(-1)).toBe("menfess-generated");
    await owner.generatedGraphicJob.update({ where: { id: job.id }, data: { completedAt: new Date() } });
  });
});
