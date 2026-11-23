import { randomBytes, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import {
  createAdminModerationRepository,
  ModerationError,
} from "../../src/lib/admin-moderation";
import { createPublicMenfessRepository } from "../../src/lib/public-api/repository";

const databaseName = "bawean_d1_test";
const prefix = `P6 moderation ${randomUUID()}`;

function requiredLocalConnection(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required.`);
  const url = new URL(value);
  const role = decodeURIComponent(url.username);
  if (
    !["localhost", "127.0.0.1", "::1"].includes(url.hostname) ||
    url.pathname !== `/${databaseName}` ||
    (name === "POSTGRES_TEST_OWNER_URL" && role !== "postgres") ||
    (name === "DATABASE_URL" && !role.startsWith("bawean_app"))
  ) {
    throw new Error(`${name} must target the isolated PostgreSQL test database.`);
  }
  return value;
}

function prismaClient(connectionString: string) {
  return new PrismaClient({
    adapter: new PrismaPg(
      { connectionString, max: 6, ssl: false },
      { schema: "app_private" },
    ),
  });
}

describe("moderation workflow on PostgreSQL 17", () => {
  const owner = prismaClient(requiredLocalConnection("POSTGRES_TEST_OWNER_URL"));
  const runtime = prismaClient(requiredLocalConnection("DATABASE_URL"));
  const moderation = createAdminModerationRepository(runtime);
  const publicRepository = createPublicMenfessRepository(runtime);
  const adminId = randomUUID();
  const memberId = randomUUID();

  beforeAll(async () => {
    await owner.user.create({
      data: {
        id: adminId,
        name: "P6 Test Administrator",
        email: `p6-admin-${adminId}@example.test`,
        emailVerified: true,
        role: "admin",
      },
    });
    await owner.user.create({
      data: {
        id: memberId,
        name: "P6 Test Member",
        email: `p6-member-${memberId}@example.test`,
        role: "none",
      },
    });
  });

  afterAll(async () => {
    await Promise.all([runtime.$disconnect(), owner.$disconnect()]);
  });

  async function submission(label: string) {
    const message = `${prefix} ${label}`;
    const result = await publicRepository.submitMenfess(
      "curhat",
      message,
      `bmi_${randomBytes(32).toString("base64url")}`,
    );
    if (!("credentials" in result)) {
      throw new Error("Test category is unavailable.");
    }
    const stored = await owner.menfess.findFirstOrThrow({
      where: { message },
      select: { id: true },
    });
    return { id: stored.id, credentials: result.credentials };
  }

  async function attachedPhoto(label: string) {
    const photoId = randomUUID();
    const digest = Uint8Array.from(randomBytes(32));
    await runtime.$queryRaw`
      INSERT INTO app_private.menfess_photo
        (id, object_path, content_type, byte_size, content_sha256, state)
      VALUES (${photoId}::uuid, ${`photos/${randomUUID()}.png`}, 'image/png', 72, ${digest}, 'STAGED')
      RETURNING id
    `;
    const message = `${prefix} ${label}`;
    const result = await publicRepository.submitMenfess(
      "curhat", message, `bmi_${randomBytes(32).toString("base64url")}`,
      { id: photoId, contentSha256: digest },
    );
    expect(result.kind).toBe("created");
    const menfess = await owner.menfess.findFirstOrThrow({ where: { message } });
    return { id: menfess.id, photoId };
  }

  it("shows a stored song request in the authorized moderation projection", async () => {
    const message = `${prefix} song detail`;
    const result = await publicRepository.submitMenfess(
      "curhat", message, `bmi_${randomBytes(32).toString("base64url")}`,
      undefined, "Lagu — Artis",
    );
    expect(result.kind).toBe("created");
    const item = await owner.menfess.findFirstOrThrow({ where: { message }, select: { id: true } });
    expect((await moderation.detail(item.id))?.songRequest).toBe("Lagu — Artis");
    expect((await moderation.list({ page: 1, pageSize: 50, status: "PENDING", sort: "desc" })).items.find((row) => row.id === item.id)?.songRequest).toBe("Lagu — Artis");
  });

  it("attaches one private photo and retains it until a terminal moderation commit", async () => {
    const photoId = randomUUID();
    const path = `photos/${randomUUID()}.png`;
    const digest = Uint8Array.from(randomBytes(32));
    await runtime.$queryRaw`
      INSERT INTO app_private.menfess_photo
        (id, object_path, content_type, byte_size, content_sha256, state)
      VALUES (${photoId}::uuid, ${path}, 'image/png', 72, ${digest}, 'STAGED')
      RETURNING id
    `;
    const message = `${prefix} photo approval`;
    const submitted = await publicRepository.submitMenfess(
      "curhat", message, `bmi_${randomBytes(32).toString("base64url")}`,
      { id: photoId, contentSha256: digest },
    );
    expect(submitted.kind).toBe("created");
    const menfess = await owner.menfess.findFirstOrThrow({ where: { message } });
    const pending = await runtime.menfessPhoto.findUniqueOrThrow({ where: { id: photoId } });
    expect(pending).toMatchObject({ menfessId: menfess.id, state: "ATTACHED" });
    expect((await moderation.list({ page: 1, pageSize: 50, status: "PENDING", sort: "desc" })).items.find((item) => item.id === menfess.id)?.hasPhoto).toBe(true);
    expect((await moderation.detail(menfess.id))?.photo?.state).toBe("ATTACHED");

    await moderation.moderate({ id: menfess.id, actorUserId: adminId, action: "APPROVE", expectedVersion: 0 });
    expect((await runtime.menfessPhoto.findUniqueOrThrow({ where: { id: photoId } })).state).toBe("ATTACHED");
    await moderation.moderate({ id: menfess.id, actorUserId: adminId, action: "PUBLISH", expectedVersion: 1 });
    expect((await runtime.menfessPhoto.findUniqueOrThrow({ where: { id: photoId } })).state).toBe("DELETE_PENDING");
    expect(await owner.moderationLog.count({ where: { menfessId: menfess.id } })).toBe(2);
    await expect(runtime.menfessPhoto.updateMany({ where: { id: photoId }, data: { objectPath: `photos/${randomUUID()}.png` } })).rejects.toThrow();
    expect((await runtime.menfessPhoto.updateMany({
      where: { id: photoId, state: "DELETE_PENDING" },
      data: { state: "CLEANING", updatedAt: new Date() },
    })).count).toBe(1);
    expect((await runtime.menfessPhoto.deleteMany({ where: { id: photoId, state: "CLEANING" } })).count).toBe(1);
  });

  it("marks a rejected photo for cleanup only after rejection commits", async () => {
    const photoId = randomUUID();
    const digest = Uint8Array.from(randomBytes(32));
    await runtime.$queryRaw`
      INSERT INTO app_private.menfess_photo
        (id, object_path, content_type, byte_size, content_sha256, state)
      VALUES (${photoId}::uuid, ${`photos/${randomUUID()}.png`}, 'image/png', 72, ${digest}, 'STAGED')
      RETURNING id
    `;
    const message = `${prefix} photo rejection`;
    const result = await publicRepository.submitMenfess("curhat", message, `bmi_${randomBytes(32).toString("base64url")}`, {
      id: photoId, contentSha256: digest,
    });
    expect(result.kind).toBe("created");
    const menfess = await owner.menfess.findFirstOrThrow({ where: { message } });
    await expect(moderation.moderate({ id: menfess.id, actorUserId: adminId, action: "PUBLISH", expectedVersion: 0 })).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
    expect((await runtime.menfessPhoto.findUniqueOrThrow({ where: { id: photoId } })).state).toBe("ATTACHED");
    await moderation.moderate({ id: menfess.id, actorUserId: adminId, action: "REJECT", expectedVersion: 0, reason: "Tidak sesuai aturan." });
    expect((await runtime.menfessPhoto.findUniqueOrThrow({ where: { id: photoId } })).state).toBe("DELETE_PENDING");
  });

  it("retains due photo records while deleting independent due text records", async () => {
    const text = await submission("due text retention");
    const photo = await attachedPhoto("due photo retention");
    await owner.$executeRaw`
      UPDATE app_private.menfess SET submitted_at = clock_timestamp() - INTERVAL '91 days'
      WHERE id IN (${text.id}::uuid, ${photo.id}::uuid)
    `;
    await owner.$queryRaw`SELECT * FROM app_private.run_retention_cleanup(500)`;
    expect(await owner.menfess.findUnique({ where: { id: text.id } })).toBeNull();
    expect(await owner.menfess.findUnique({ where: { id: photo.id } })).not.toBeNull();
    expect((await owner.menfessPhoto.findUniqueOrThrow({ where: { id: photo.photoId } })).state).toBe("ATTACHED");

    await expect(runtime.$queryRaw`SELECT app_private.queue_retention_photos(500)`).rejects.toThrow();
    await owner.$queryRaw`SELECT app_private.queue_retention_photos(500)`;
    expect((await owner.menfessPhoto.findUniqueOrThrow({ where: { id: photo.photoId } })).state).toBe("RETENTION_PENDING");
    await expect(runtime.menfessPhoto.updateMany({ where: { id: photo.photoId }, data: { state: "ATTACHED" } })).rejects.toThrow();
    await expect(moderation.moderate({ id: photo.id, actorUserId: adminId, action: "APPROVE", expectedVersion: 0 })).rejects.toThrow();
    expect((await owner.menfess.findUniqueOrThrow({ where: { id: photo.id } })).status).toBe("PENDING");

    await owner.$queryRaw`SELECT app_private.set_menfess_legal_hold(${photo.id}::uuid, 'Isolated legal hold test') IS NULL AS result`;
    expect((await owner.menfessPhoto.findUniqueOrThrow({ where: { id: photo.photoId } })).state).toBe("ATTACHED");
    await owner.$queryRaw`SELECT * FROM app_private.run_retention_cleanup(500)`;
    expect(await owner.menfess.findUnique({ where: { id: photo.id } })).not.toBeNull();
    await owner.$queryRaw`SELECT app_private.release_menfess_legal_hold(${photo.id}::uuid) IS NULL AS result`;
    await owner.$queryRaw`SELECT app_private.queue_retention_photos(500)`;
    expect((await runtime.menfessPhoto.updateMany({
      where: { id: photo.photoId, state: "RETENTION_PENDING" },
      data: { state: "CLEANING", updatedAt: new Date() },
    })).count).toBe(1);
    await expect(owner.$queryRaw`SELECT app_private.set_menfess_legal_hold(${photo.id}::uuid, 'Too late') IS NULL AS result`).rejects.toThrow();
    await owner.$queryRaw`SELECT * FROM app_private.run_retention_cleanup(500)`;
    expect(await owner.menfess.findUnique({ where: { id: photo.id } })).not.toBeNull();
    // The real worker calls Storage.remove first. A tombstone then prevents
    // moderation until owner retention removes it and the menfess atomically.
    expect((await runtime.menfessPhoto.updateMany({
      where: { id: photo.photoId, state: "CLEANING", retentionQueuedAt: { not: null } },
      data: { state: "RETENTION_CLEANED", updatedAt: new Date() },
    })).count).toBe(1);
    await expect(moderation.moderate({ id: photo.id, actorUserId: adminId, action: "APPROVE", expectedVersion: 0 })).rejects.toThrow();
    await owner.$queryRaw`SELECT app_private.set_menfess_legal_hold(${photo.id}::uuid, 'Preserve remaining data') IS NULL AS result`;
    await owner.$queryRaw`SELECT * FROM app_private.run_retention_cleanup(500)`;
    expect(await owner.menfess.findUnique({ where: { id: photo.id } })).not.toBeNull();
    await owner.$queryRaw`SELECT app_private.release_menfess_legal_hold(${photo.id}::uuid) IS NULL AS result`;
    await owner.$queryRaw`SELECT * FROM app_private.run_retention_cleanup(500)`;
    expect(await owner.menfessPhoto.findUnique({ where: { id: photo.photoId } })).toBeNull();
    expect(await owner.menfess.findUnique({ where: { id: photo.id } })).toBeNull();
  });

  it("serializes retention queueing against concurrent moderation", async () => {
    const photo = await attachedPhoto("retention moderation race");
    await owner.$executeRaw`
      UPDATE app_private.menfess SET submitted_at = clock_timestamp() - INTERVAL '91 days'
      WHERE id = ${photo.id}::uuid
    `;
    const [moderationResult, queueResult] = await Promise.allSettled([
      moderation.moderate({ id: photo.id, actorUserId: adminId, action: "APPROVE", expectedVersion: 0 }),
      owner.$queryRaw`SELECT app_private.queue_retention_photos(500)`,
    ]);
    expect(queueResult.status).toBe("fulfilled");
    const stored = await owner.menfess.findUniqueOrThrow({ where: { id: photo.id } });
    const storedPhoto = await owner.menfessPhoto.findUniqueOrThrow({ where: { id: photo.photoId } });
    if (moderationResult.status === "fulfilled") {
      expect(stored.status).toBe("APPROVED");
      expect(storedPhoto.state).toBe("ATTACHED");
      expect(await owner.moderationLog.count({ where: { menfessId: photo.id } })).toBe(1);
    } else {
      expect(stored.status).toBe("PENDING");
      expect(storedPhoto.state).toBe("RETENTION_PENDING");
      expect(await owner.moderationLog.count({ where: { menfessId: photo.id } })).toBe(0);
    }
  });

  it("keeps photo retention functions owner-only and the photo table private", async () => {
    const [security] = await owner.$queryRaw<Array<{
      photo_rls: boolean;
      queue_owner: string;
      queue_definer: boolean;
      queue_search_path: string[];
      runtime_queue_execute: boolean;
      anon_queue_execute: boolean;
      runtime_photo_truncate: boolean;
      anon_photo_select: boolean;
    }>>`
      SELECT
        table_class.relrowsecurity AS photo_rls,
        function_owner.rolname AS queue_owner,
        procedure.prosecdef AS queue_definer,
        procedure.proconfig AS queue_search_path,
        pg_catalog.has_function_privilege('bawean_app', procedure.oid, 'EXECUTE') AS runtime_queue_execute,
        pg_catalog.has_function_privilege('anon', procedure.oid, 'EXECUTE') AS anon_queue_execute,
        pg_catalog.has_table_privilege('bawean_app', table_class.oid, 'TRUNCATE') AS runtime_photo_truncate,
        pg_catalog.has_table_privilege('anon', table_class.oid, 'SELECT') AS anon_photo_select
      FROM pg_catalog.pg_class AS table_class
      JOIN pg_catalog.pg_namespace AS table_namespace ON table_namespace.oid = table_class.relnamespace
      JOIN pg_catalog.pg_proc AS procedure ON procedure.proname = 'queue_retention_photos'
      JOIN pg_catalog.pg_namespace AS function_namespace ON function_namespace.oid = procedure.pronamespace
      JOIN pg_catalog.pg_roles AS function_owner ON function_owner.oid = procedure.proowner
      WHERE table_namespace.nspname = 'app_private' AND table_class.relname = 'menfess_photo'
        AND function_namespace.nspname = 'app_private'
    `;
    expect(security).toMatchObject({
      photo_rls: true,
      queue_owner: "postgres",
      queue_definer: true,
      queue_search_path: ['search_path=""'],
      runtime_queue_execute: false,
      anon_queue_execute: false,
      runtime_photo_truncate: false,
      anon_photo_select: false,
    });
  });

  it("approves and publishes with matching append-only audit history and tracking state", async () => {
    const { id, credentials } = await submission("approve and publish");
    await expect(
      moderation.moderate({
        id,
        actorUserId: adminId,
        action: "APPROVE",
        expectedVersion: 0,
      }),
    ).resolves.toMatchObject({ status: "APPROVED", version: 1 });
    await expect(
      moderation.moderate({
        id,
        actorUserId: adminId,
        action: "PUBLISH",
        expectedVersion: 1,
        publicationReference:
          "https://www.instagram.com/p/AbCdEf12345/",
      }),
    ).resolves.toMatchObject({ status: "PUBLISHED", version: 2 });

    expect(await publicRepository.findPublicStatus(credentials.trackingCode)).toBe(
      "PUBLISHED",
    );
    const detail = await moderation.detail(id);
    expect(detail?.moderationLogs.map((log) => log.action)).toEqual([
      "MARK_PUBLISHED",
      "APPROVE",
    ]);
    expect(detail?.moderationLogs.map((log) => log.actor.name)).toEqual([
      "P6 Test Administrator",
      "P6 Test Administrator",
    ]);
    expect(detail?.publishedAt).toBeInstanceOf(Date);
    expect(detail?.publicationReference).toBe(
      "https://www.instagram.com/p/AbCdEf12345/",
    );
    expect(detail?.moderationLogs[0]?.note).toBe(
      "Referensi Instagram: https://www.instagram.com/p/AbCdEf12345/",
    );
  });

  it("records publication removal separately without changing lifecycle status", async () => {
    const { id } = await submission("publication removal");
    await moderation.moderate({ id, actorUserId: adminId, action: "APPROVE", expectedVersion: 0 });
    await moderation.moderate({ id, actorUserId: adminId, action: "PUBLISH", expectedVersion: 1 });
    await moderation.recordPublicationRemoval({
      id,
      actorUserId: adminId,
      reason: "Affected party request reviewed and Instagram post removed.",
    });

    const detail = await moderation.detail(id);
    expect(detail?.status).toBe("PUBLISHED");
    expect(detail?.version).toBe(2);
    expect(detail?.publicationRemoval?.reason).toContain("Affected party");
    await expect(
      moderation.recordPublicationRemoval({ id, actorUserId: adminId, reason: "duplicate" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      owner.publicationRemoval.updateMany({ where: { menfessId: id }, data: { reason: "tampered" } }),
    ).rejects.toThrow();
  });

  it("rejects actions that violate the existing status lifecycle", async () => {
    const { id } = await submission("invalid transition");
    await expect(
      moderation.moderate({
        id,
        actorUserId: adminId,
        action: "PUBLISH",
        expectedVersion: 0,
      }),
    ).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
  });

  it("requires and records a rejection reason without exposing it to tracking", async () => {
    const { id, credentials } = await submission("mandatory rejection reason");
    await expect(
      moderation.moderate({
        id,
        actorUserId: adminId,
        action: "REJECT",
        expectedVersion: 0,
      }),
    ).rejects.toMatchObject({ code: "REASON_REQUIRED" });
    await moderation.moderate({
      id,
      actorUserId: adminId,
      action: "REJECT",
      expectedVersion: 0,
      reason: "Pesan tidak sesuai aturan komunitas.",
    });

    expect(await publicRepository.findPublicStatus(credentials.trackingCode)).toBe(
      "REJECTED",
    );
    const detail = await moderation.detail(id);
    expect(detail?.moderationLogs[0]?.note).toBe(
      "Pesan tidak sesuai aturan komunitas.",
    );
  });

  it("serializes concurrent decisions and rejects stale versions without duplicate logs", async () => {
    const { id } = await submission("concurrent action");
    const results = await Promise.allSettled([
      moderation.moderate({
        id,
        actorUserId: adminId,
        action: "APPROVE",
        expectedVersion: 0,
      }),
      moderation.moderate({
        id,
        actorUserId: adminId,
        action: "REJECT",
        expectedVersion: 0,
        reason: "Keputusan paralel.",
      }),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((result) => result.status === "rejected");
    expect(rejected?.status).toBe("rejected");
    if (rejected?.status === "rejected") {
      expect(rejected.reason).toBeInstanceOf(ModerationError);
      expect(rejected.reason.code).toBe("CONFLICT");
    }
    const finalState = await owner.menfess.findUniqueOrThrow({
      where: { id },
      select: { version: true },
    });
    expect(finalState.version).toBe(1);
    expect(await owner.moderationLog.count({ where: { menfessId: id } })).toBe(1);
  });

  it("rolls back a status update if database audit authorization rejects the actor", async () => {
    const { id } = await submission("rollback on audit rejection");
    await expect(
      moderation.moderate({
        id,
        actorUserId: memberId,
        action: "APPROVE",
        expectedVersion: 0,
      }),
    ).rejects.toThrow();

    const persisted = await owner.menfess.findUniqueOrThrow({
      where: { id },
      select: { status: true, version: true },
    });
    expect(persisted).toEqual({ status: "PENDING", version: 0 });
    expect(await owner.moderationLog.count({ where: { menfessId: id } })).toBe(0);
  });

  it("keeps moderation history append-only for runtime and owner operations", async () => {
    const { id } = await submission("append-only audit");
    await moderation.moderate({
      id,
      actorUserId: adminId,
      action: "APPROVE",
      expectedVersion: 0,
    });
    const log = await owner.moderationLog.findFirstOrThrow({
      where: { menfessId: id },
      select: { id: true },
    });

    await expect(
      runtime.moderationLog.updateMany({
        where: { id: log.id },
        data: { note: "tampered" },
      }),
    ).rejects.toThrow();
    await expect(
      runtime.moderationLog.deleteMany({ where: { id: log.id } }),
    ).rejects.toThrow();
    await expect(
      owner.$executeRaw`TRUNCATE TABLE app_private.moderation_log`,
    ).rejects.toThrow();
    expect(await owner.moderationLog.count({ where: { menfessId: id } })).toBe(1);
  });

  it("lists submissions with status, category, message search, sort, and pagination filters", async () => {
    const pending = await submission("filter searchable phrase");
    const approved = await submission("filter approved phrase");
    await moderation.moderate({
      id: approved.id,
      actorUserId: adminId,
      action: "APPROVE",
      expectedVersion: 0,
    });
    const result = await moderation.list({
      page: 1,
      pageSize: 1,
      status: "PENDING",
      category: "curhat",
      search: "searchable phrase",
      sort: "desc",
    });

    expect(result.total).toBe(1);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.id).toBe(pending.id);
    expect(result.items[0]).not.toHaveProperty("trackingCodeDigest");
  });

  it("reports approved and published lifecycle counts separately", async () => {
    const before = await moderation.dashboard();
    const pending = await submission("dashboard pending");
    const approved = await submission("dashboard approved");
    const published = await submission("dashboard published");
    const rejected = await submission("dashboard rejected");

    await moderation.moderate({
      id: approved.id,
      actorUserId: adminId,
      action: "APPROVE",
      expectedVersion: 0,
    });
    await moderation.moderate({
      id: published.id,
      actorUserId: adminId,
      action: "APPROVE",
      expectedVersion: 0,
    });
    await moderation.moderate({
      id: published.id,
      actorUserId: adminId,
      action: "PUBLISH",
      expectedVersion: 1,
    });
    await moderation.moderate({
      id: rejected.id,
      actorUserId: adminId,
      action: "REJECT",
      expectedVersion: 0,
      reason: "Dashboard test rejection.",
    });

    const after = await moderation.dashboard();
    expect(after.stats).toEqual({
      total: before.stats.total + 4,
      pending: before.stats.pending + 1,
      approved: before.stats.approved + 1,
      published: before.stats.published + 1,
      rejected: before.stats.rejected + 1,
    });
    expect(pending.id).toBeTruthy();
  });
});
