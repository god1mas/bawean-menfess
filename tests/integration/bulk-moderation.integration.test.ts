import { randomBytes, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { createBulkModerationRepository } from "../../src/lib/admin-bulk-moderation";
import { createAdminModerationRepository } from "../../src/lib/admin-moderation";
import { createPublicMenfessRepository } from "../../src/lib/public-api/repository";

function localClient(name: string) {
  const value = process.env[name];
  if (!value) throw new Error("Disposable connection missing.");
  const url = new URL(value);
  if (!["127.0.0.1", "localhost"].includes(url.hostname) || url.pathname !== "/bawean_bulk_test" || decodeURIComponent(url.username) !== (name === "BULK_TEST_OWNER_URL" ? "postgres" : "bawean_app")) throw new Error("Only disposable database permitted.");
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: value, ssl: false, max: 6 }, { schema: "app_private" }) });
}

describe("atomic bulk moderation with restricted PostgreSQL runtime", () => {
  const owner = localClient("BULK_TEST_OWNER_URL");
  const runtime = localClient("BULK_TEST_RUNTIME_URL");
  const actor = randomUUID();
  const secret = "synthetic-bulk-signing-key-32-bytes-long";
  const bulk = createBulkModerationRepository(runtime, () => secret);
  const individual = createAdminModerationRepository(runtime);
  const publicRepository = createPublicMenfessRepository(runtime);
  beforeAll(async () => { await owner.user.create({ data: { id: actor, name: "Synthetic Bulk Admin", email: `${actor}@example.test`, role: "admin" } }); });
  afterAll(async () => { await Promise.all([owner.$disconnect(), runtime.$disconnect()]); });
  async function submission() {
    const message = `Bulk synthetic ${randomUUID()}`;
    await publicRepository.submitMenfess("curhat", message, `bmi_${randomBytes(32).toString("base64url")}`);
    return owner.menfess.findFirstOrThrow({ where: { message } });
  }

  it("approves across pagination, excludes new targets, audits once and safely replays", async () => {
    const rows = await Promise.all(Array.from({ length: 23 }, submission));
    const preview = await bulk.preview("APPROVE", actor);
    expect(preview.count).toBeGreaterThanOrEqual(23);
    const later = await submission();
    const result = await bulk.execute(preview.token, actor);
    expect(result.count).toBe(preview.count);
    expect((await owner.menfess.findUniqueOrThrow({ where: { id: later.id } })).status).toBe("PENDING");
    const before = await owner.menfess.findUniqueOrThrow({ where: { id: rows[0]!.id } });
    expect(before.status).toBe("APPROVED");
    expect(before.version).toBe(1);
    expect((await bulk.execute(preview.token, actor)).replayed).toBe(true);
    expect(await owner.menfess.findUniqueOrThrow({ where: { id: before.id } })).toEqual(before);
    expect(await owner.moderationLog.count({ where: { menfessId: { in: rows.map((row) => row.id) }, action: "APPROVE" } })).toBe(23);
  });

  it("cancels all targets when one version changes and preserves rejected and published records", async () => {
    const a = await submission(); const b = await submission();
    const preview = await bulk.preview("APPROVE", actor);
    await individual.moderate({ id: a.id, actorUserId: actor, action: "REJECT", expectedVersion: a.version, reason: "Synthetic rejection" });
    await expect(bulk.execute(preview.token, actor)).rejects.toThrow("STALE");
    expect((await owner.menfess.findUniqueOrThrow({ where: { id: b.id } })).status).toBe("PENDING");
    expect(await owner.moderationLog.count({ where: { menfessId: b.id } })).toBe(0);
    const rejected = await owner.menfess.findUniqueOrThrow({ where: { id: a.id } });
    const publish = await bulk.preview("PUBLISH", actor);
    const published = await bulk.execute(publish.token, actor);
    expect(published.count).toBe(publish.count);
    expect(await owner.menfess.findUniqueOrThrow({ where: { id: a.id } })).toEqual(rejected);
    expect((await owner.menfess.findUniqueOrThrow({ where: { id: b.id } })).status).toBe("PENDING");
    const untouched = await owner.menfess.findFirstOrThrow({ where: { status: "PUBLISHED" } });
    expect(untouched.publishedAt).not.toBeNull();
    const empty = await bulk.preview("PUBLISH", actor);
    expect(empty.count).toBe(0);
    expect((await bulk.execute(empty.token, actor)).count).toBe(0);
    expect(await owner.menfess.findUniqueOrThrow({ where: { id: untouched.id } })).toEqual(untouched);
  });

  it("handles duplicate concurrent execution without duplicate logs", async () => {
    const a = await submission();
    const preview = await bulk.preview("APPROVE", actor);
    const results = await Promise.allSettled([bulk.execute(preview.token, actor), bulk.execute(preview.token, actor)]);
    expect(results.some((result) => result.status === "fulfilled")).toBe(true);
    expect(await owner.moderationLog.count({ where: { menfessId: a.id, action: "APPROVE" } })).toBe(1);
    expect((await owner.menfess.findUniqueOrThrow({ where: { id: a.id } })).version).toBe(1);
  });

  it("rolls back earlier transitions and audits when a later transition fails", async () => {
    const a = await submission(); const b = await submission();
    const broken = new Proxy(runtime, { get(target, key) {
      if (key === "$transaction") return (work: Parameters<typeof runtime.$transaction>[0]) => runtime.$transaction(async (tx) => {
        const original = tx.menfess.updateMany.bind(tx.menfess);
        let writes = 0;
        tx.menfess.updateMany = ((...args: Parameters<typeof original>) => { if (++writes === 2) throw new Error("Synthetic failure"); return original(...args); }) as unknown as typeof original;
        return (work as (value: typeof tx) => Promise<unknown>)(tx);
      });
      return Reflect.get(target, key);
    } });
    const failing = createBulkModerationRepository(broken, () => secret);
    const preview = await failing.preview("APPROVE", actor);
    await expect(failing.execute(preview.token, actor)).rejects.toThrow("Synthetic failure");
    for (const row of [a, b]) {
      expect((await owner.menfess.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("PENDING");
      expect(await owner.moderationLog.count({ where: { menfessId: row.id } })).toBe(0);
    }
  });

  it("denies expired, tampered and cross-admin previews without writes", async () => {
    const fixed = Date.now();
    const expired = createBulkModerationRepository(runtime, () => secret, () => fixed);
    const preview = await expired.preview("APPROVE", actor);
    await expect(createBulkModerationRepository(runtime, () => secret, () => fixed + 120_000).execute(preview.token, actor)).rejects.toThrow("EXPIRED");
    await expect(bulk.execute(preview.token, randomUUID())).rejects.toThrow("INVALID_PREVIEW");
    await expect(bulk.execute(`${preview.token}x`, actor)).rejects.toThrow("INVALID_PREVIEW");
  });

  it("rechecks expiration after acquiring row locks, before any write", async () => {
    const fixed = Date.now();
    const pending = await submission();
    const preview = await createBulkModerationRepository(runtime, () => secret, () => fixed).preview("APPROVE", actor);
    let reads = 0;
    const delayed = createBulkModerationRepository(runtime, () => secret, () => reads++ < 2 ? fixed : fixed + 120_000);
    await expect(delayed.execute(preview.token, actor)).rejects.toThrow("EXPIRED");
    expect((await owner.menfess.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe("PENDING");
    expect(await owner.moderationLog.count({ where: { menfessId: pending.id } })).toBe(0);
  });

  it("queues attached photos on publication and preserves cleanup guards with full rollback", async () => {
    const digest = randomBytes(32);
    const photoId = randomUUID();
    await runtime.$queryRaw`
      INSERT INTO app_private.menfess_photo (id, object_path, content_type, byte_size, content_sha256, state)
      VALUES (${photoId}::uuid, ${`photos/${randomUUID()}.png`}, 'image/png', 72, ${digest}, 'STAGED') RETURNING id
    `;
    const message = `Bulk photo synthetic ${randomUUID()}`;
    await publicRepository.submitMenfess("curhat", message, `bmi_${randomBytes(32).toString("base64url")}`, { id: photoId, contentSha256: digest });
    const row = await owner.menfess.findFirstOrThrow({ where: { message } });
    const approve = await bulk.preview("APPROVE", actor);
    await bulk.execute(approve.token, actor);
    const publish = await bulk.preview("PUBLISH", actor);
    await bulk.execute(publish.token, actor);
    expect((await owner.menfessPhoto.findUniqueOrThrow({ where: { id: photoId } })).state).toBe("DELETE_PENDING");
    const log = await owner.moderationLog.findFirstOrThrow({ where: { menfessId: row.id, action: "MARK_PUBLISHED" } });
    expect(log.fromStatus).toBe("APPROVED");
    expect(log.toStatus).toBe("PUBLISHED");
    const publishedRow = await owner.menfess.findUniqueOrThrow({ where: { id: row.id } });
    expect(publishedRow.version).toBe(2);
    expect(publishedRow.publishedAt).toEqual(publishedRow.updatedAt);
    expect(publishedRow.publicationReference).toBeNull();

    const blocked = await submission();
    const other = await submission();
    // Simulate an existing retention worker, using only this disposable owner.
    await owner.$queryRaw`
      INSERT INTO app_private.menfess_photo (object_path, content_type, byte_size, content_sha256, state, menfess_id)
      VALUES (${`photos/${randomUUID()}.png`}, 'image/png', 72, ${randomBytes(32)}, 'CLEANING', ${blocked.id}::uuid) RETURNING id
    `;
    const stale = await bulk.preview("APPROVE", actor);
    await expect(bulk.execute(stale.token, actor)).rejects.toThrow();
    for (const target of [blocked, other]) {
      expect((await owner.menfess.findUniqueOrThrow({ where: { id: target.id } })).status).toBe("PENDING");
      expect(await owner.moderationLog.count({ where: { menfessId: target.id } })).toBe(0);
    }
  });
});
