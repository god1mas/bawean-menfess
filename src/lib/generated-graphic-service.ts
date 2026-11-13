import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { PrismaClient } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

export const GENERATED_BUCKET = "menfess-generated";
export const GRAPHIC_RETENTION_MS = 30 * 24 * 60 * 60 * 1_000;
export const GRAPHIC_CLEANUP_LEAD_MS = 3 * 24 * 60 * 60 * 1_000;
const CLAIM_STALE_MS = 15 * 60 * 1_000;
const MAX_BATCH = 25;

function storage() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Private generated-image storage is not configured.");
  const origin = new URL(url);
  if (origin.protocol !== "https:" || !origin.hostname.endsWith(".supabase.co")) {
    throw new Error("Invalid private generated-image storage origin.");
  }
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  }).storage.from(GENERATED_BUCKET);
}

export function validGeneratedPath(value: string) {
  return /^graphics\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.png$/.test(value);
}

export class GraphicConflict extends Error {
  constructor(message = "Kiriman berubah atau tidak dapat disimpan.") { super(message); }
}

export async function saveGeneratedSlides(input: {
  menfessId: string;
  actorUserId: string;
  expectedVersion: number;
  slides: Buffer[];
}) {
  if (!input.slides.length || input.slides.length > 12 ||
      input.slides.some((slide) => slide.length < 1 || slide.length > 8_388_608)) {
    throw new Error("Jumlah atau ukuran slide tidak valid.");
  }
  const batchId = randomUUID();
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + GRAPHIC_RETENTION_MS);
  const rows = input.slides.map((bytes, index) => ({
    id: randomUUID(),
    menfessId: input.menfessId,
    creatorUserId: input.actorUserId,
    batchId,
    slideIndex: index,
    objectPath: `graphics/${randomUUID()}.png`,
    byteSize: bytes.length,
    contentSha256: createHash("sha256").update(bytes).digest(),
    state: "STAGED",
    createdAt,
    expiresAt,
  }));

  await prisma.$transaction(async (tx) => {
    const [parent] = await tx.$queryRaw<Array<{ status: string; version: number }>>`
      SELECT status, version FROM app_private.menfess
      WHERE id = ${input.menfessId}::uuid FOR UPDATE
    `;
    if (!parent || parent.status !== "APPROVED" || parent.version !== input.expectedVersion) {
      throw new GraphicConflict();
    }
    await tx.generatedGraphic.createMany({ data: rows });
  });

  try {
    for (const [index, row] of rows.entries()) {
      const { error } = await storage().upload(row.objectPath, Uint8Array.from(input.slides[index]!), {
        contentType: "image/png", cacheControl: "0", upsert: false,
      });
      if (error) throw error;
    }
  } catch (error) {
    // The server may have accepted an upload before its response was lost.
    // Keep every staged path and let the bounded reconciler remove them.
    await prisma.$transaction(async (tx) => {
      await tx.generatedGraphic.updateMany({
        where: { batchId, state: "STAGED" },
        data: { state: "DELETE_PENDING", updatedAt: new Date(), lastErrorAt: new Date() },
      });
      await tx.generatedGraphicAudit.create({
        data: { menfessId: input.menfessId, actorUserId: input.actorUserId, action: "SAVE_FAILED", detail: { batchId } },
      });
    });
    throw error;
  }

  const saved = await prisma.$transaction(async (tx) => {
    const [parent] = await tx.$queryRaw<Array<{ status: string; version: number }>>`
      SELECT status, version FROM app_private.menfess
      WHERE id = ${input.menfessId}::uuid FOR UPDATE
    `;
    const active = parent?.status === "APPROVED" && parent.version === input.expectedVersion;
    const result = await tx.generatedGraphic.updateMany({
      where: { batchId, state: "STAGED" },
      data: { state: active ? "ACTIVE" : "DELETE_PENDING", updatedAt: new Date() },
    });
    if (result.count !== rows.length) throw new Error("Generated graphic staging changed unexpectedly.");
    await tx.generatedGraphicAudit.create({
      data: {
        menfessId: input.menfessId, actorUserId: input.actorUserId,
        action: active ? "SAVED" : "SAVE_FAILED", detail: { batchId, slides: rows.length },
      },
    });
    return active;
  });
  if (!saved) throw new GraphicConflict("Kiriman berubah ketika grafis disimpan; hasil diantrekan untuk penghapusan.");
  return { batchId, count: rows.length, expiresAt };
}

export async function listSavedGraphics(menfessId?: string) {
  const rows = await prisma.generatedGraphic.findMany({
    where: { ...(menfessId ? { menfessId } : {}), state: { not: "DELETED" } },
    orderBy: [{ createdAt: "desc" }, { slideIndex: "asc" }],
    take: 100,
    select: {
      id: true, menfessId: true, batchId: true, slideIndex: true,
      byteSize: true, state: true, createdAt: true, expiresAt: true,
      lastErrorAt: true, menfess: { select: { legalHoldAt: true } },
    },
  });
  return rows.map(({ menfess, ...row }) => ({ ...row, held: menfess.legalHoldAt !== null }));
}

export async function downloadSavedGraphic(id: string) {
  const row = await prisma.generatedGraphic.findUnique({
    where: { id },
    select: { objectPath: true, state: true, expiresAt: true, contentSha256: true, menfess: { select: { status: true } } },
  });
  if (!row || row.state !== "ACTIVE" || row.menfess.status !== "APPROVED" ||
      row.expiresAt.getTime() <= Date.now() ||
      !validGeneratedPath(row.objectPath)) return null;
  const { data, error } = await storage().download(row.objectPath);
  if (error || !data) throw new Error("Private generated-image download failed.");
  const bytes = Buffer.from(await data.arrayBuffer());
  const digest = createHash("sha256").update(bytes).digest();
  if (!Buffer.from(row.contentSha256).equals(digest)) throw new Error("Generated-image digest mismatch.");
  return bytes;
}

export async function queueGeneratedGraphic(id: string, actorUserId: string) {
  return prisma.$transaction(async (tx) => {
    const [parent] = await tx.$queryRaw<Array<{ held: boolean }>>`
      SELECT menfess.legal_hold_at IS NOT NULL AS held
      FROM app_private.menfess AS menfess
      JOIN app_private.generated_graphic AS asset ON asset.menfess_id = menfess.id
      WHERE asset.id = ${id}::uuid FOR UPDATE OF menfess
    `;
    if (!parent) return "missing" as const;
    if (parent.held) return "held" as const;
    const result = await tx.generatedGraphic.updateMany({
      where: { id, state: "ACTIVE" }, data: { state: "DELETE_PENDING", updatedAt: new Date() },
    });
    if (result.count) {
      await tx.generatedGraphicAudit.create({ data: { assetId: id, actorUserId, action: "QUEUED" } });
    }
    return result.count ? "queued" as const : "unchanged" as const;
  });
}

type Candidate = { id: string; menfessId: string; objectPath: string; state: string; jobId: string | null };

async function removeCandidate(candidate: Candidate, actorUserId?: string, database: PrismaClient = prisma) {
  if (!validGeneratedPath(candidate.objectPath)) throw new Error("Invalid generated-image path.");
  const claimedAt = new Date();
  const claimed = await database.$transaction(async (tx) => {
    const [parent] = await tx.$queryRaw<Array<{ held: boolean }>>`
      SELECT legal_hold_at IS NOT NULL AS held FROM app_private.menfess
      WHERE id = ${candidate.menfessId}::uuid FOR UPDATE
    `;
    if (!parent || parent.held) return false;
    const result = await tx.generatedGraphic.updateMany({
      where: {
        id: candidate.id, state: candidate.state,
        ...(candidate.state === "CLEANING" ? { updatedAt: { lt: new Date(Date.now() - CLAIM_STALE_MS) } } : {}),
        ...(candidate.state === "STAGED" ? { updatedAt: { lt: new Date(Date.now() - CLAIM_STALE_MS) } } : {}),
      },
      data: { state: "CLEANING", updatedAt: claimedAt },
    });
    return result.count === 1;
  });
  if (!claimed) return "skipped" as const;
  try {
    const { error } = await storage().remove([candidate.objectPath]);
    if (error) throw error;
    const recorded = await database.$transaction(async (tx) => {
      const updated = await tx.generatedGraphic.updateMany({
        where: { id: candidate.id, state: "CLEANING", updatedAt: claimedAt },
        data: { state: "DELETED", deletedAt: new Date(), updatedAt: new Date(), lastErrorAt: null },
      });
      if (updated.count !== 1) return false;
      await tx.generatedGraphicAudit.create({
        data: { menfessId: candidate.menfessId, assetId: candidate.id,
          jobId: candidate.jobId, actorUserId, action: "DELETED" },
      });
      return true;
    });
    return recorded ? "deleted" as const : "skipped" as const;
  } catch {
    // A lost Storage response can mean the object is already gone. Retrying
    // remove against the same immutable key reconciles that ambiguity.
    const recordedFailure = await database.$transaction(async (tx) => {
      const updated = await tx.generatedGraphic.updateMany({
        where: { id: candidate.id, state: "CLEANING", updatedAt: claimedAt },
        data: { state: "DELETE_PENDING", attempts: { increment: 1 },
          updatedAt: new Date(), lastErrorAt: new Date() },
      });
      if (updated.count) await tx.generatedGraphicAudit.create({
        data: { menfessId: candidate.menfessId, assetId: candidate.id,
          jobId: candidate.jobId, actorUserId, action: "DELETE_FAILED" },
      });
      return updated.count === 1;
    });
    return recordedFailure ? "failed" as const : "skipped" as const;
  }
}

export async function reconcileGeneratedGraphics(limit = MAX_BATCH, jobId?: string, actorUserId?: string, database: PrismaClient = prisma) {
  const queued = await database.$queryRaw<Array<{ queued: number }>>`
    SELECT app_private.queue_expired_graphics(${Math.min(Math.max(limit, 1), 500)}::integer) AS queued
  `;
  const stale = new Date(Date.now() - CLAIM_STALE_MS);
  const candidates = await database.generatedGraphic.findMany({
    where: {
      ...(jobId ? { jobId } : {}), menfess: { legalHoldAt: null },
      OR: [
        { state: "DELETE_PENDING", OR: [{ lastErrorAt: null }, { lastErrorAt: { lt: new Date(Date.now() - 5 * 60_000) } }] },
        { state: { in: ["STAGED", "CLEANING"] }, updatedAt: { lt: stale } },
      ],
    },
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take: Math.min(Math.max(limit, 1), MAX_BATCH),
    select: { id: true, menfessId: true, objectPath: true, state: true, jobId: true },
  });
  let deleted = 0; let failed = 0; let skipped = 0;
  for (const candidate of candidates) {
    const result = await removeCandidate(candidate, actorUserId, database);
    if (result === "deleted") deleted += 1;
    else if (result === "failed") failed += 1;
    else skipped += 1;
  }
  return { queued: queued[0]?.queued ?? 0, deleted, failed, skipped, processed: candidates.length };
}

export async function generatedGraphicCleanupBacklog(database: PrismaClient = prisma) {
  const now = new Date();
  const unheld = { legalHoldAt: null };
  const [eligible, overdue, heldExpired, retrying] = await Promise.all([
    database.generatedGraphic.count({ where: {
      menfess: unheld,
      OR: [
        { state: "ACTIVE", expiresAt: { lte: new Date(now.getTime() + GRAPHIC_CLEANUP_LEAD_MS) } },
        { state: "DELETE_PENDING", OR: [{ lastErrorAt: null }, { lastErrorAt: { lt: new Date(now.getTime() - 5 * 60_000) } }] },
        { state: { in: ["STAGED", "CLEANING"] }, updatedAt: { lt: new Date(now.getTime() - CLAIM_STALE_MS) } },
      ],
    } }),
    database.generatedGraphic.count({ where: {
      state: { not: "DELETED" }, expiresAt: { lte: now }, menfess: unheld,
    } }),
    database.generatedGraphic.count({ where: {
      state: { not: "DELETED" }, expiresAt: { lte: now }, menfess: { legalHoldAt: { not: null } },
    } }),
    database.generatedGraphic.count({ where: {
      state: "DELETE_PENDING", lastErrorAt: { not: null }, menfess: unheld,
    } }),
  ]);
  return { eligible, overdue, heldExpired, retrying };
}

export async function startBulkDelete(actorUserId: string, database: PrismaClient = prisma) {
  return database.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_catalog.pg_advisory_xact_lock(7231072001)::text AS acquired`;
    const openJob = await tx.generatedGraphicJob.findFirst({ where: { completedAt: null } });
    if (openJob) throw new GraphicConflict(`Bulk Delete sebelumnya masih berjalan (${openJob.id}).`);
    const snapshotAt = new Date();
    const heldCount = await tx.generatedGraphic.count({
      where: { state: { in: ["ACTIVE", "DELETE_PENDING"] }, menfess: { legalHoldAt: { not: null } }, jobId: null },
    });
    const job = await tx.generatedGraphicJob.create({
      data: { actorUserId, snapshotAt, heldCount },
    });
    // Lock each parent before assigning its assets, matching the deletion
    // claim and legal-hold lock order. A hold that follows this transaction
    // resets the assignment and increments held_count in the trigger.
    const [assigned] = await tx.$queryRaw<Array<{ count: bigint }>>`
      WITH eligible AS MATERIALIZED (
        SELECT asset.id FROM app_private.generated_graphic AS asset
        JOIN app_private.menfess AS menfess ON menfess.id = asset.menfess_id
        WHERE asset.job_id IS NULL AND asset.created_at <= ${snapshotAt}
          AND asset.state IN ('ACTIVE', 'DELETE_PENDING')
          AND menfess.legal_hold_at IS NULL
        FOR UPDATE OF menfess
      ), updated AS (
        UPDATE app_private.generated_graphic AS asset
        SET state = 'DELETE_PENDING', job_id = ${job.id}::uuid,
            updated_at = pg_catalog.clock_timestamp()
        FROM eligible WHERE asset.id = eligible.id
          AND asset.job_id IS NULL AND asset.state IN ('ACTIVE', 'DELETE_PENDING')
        RETURNING asset.id
      ) SELECT count(*)::bigint AS count FROM updated
    `;
    const count = Number(assigned?.count ?? 0);
    await tx.generatedGraphicAudit.create({
      data: { jobId: job.id, actorUserId, action: "BULK_STARTED",
        detail: { candidates: count, held: heldCount } },
    });
    if (count === 0) await tx.generatedGraphicJob.update({
      where: { id: job.id }, data: { completedAt: new Date() },
    });
    return { jobId: job.id, candidates: count, held: heldCount };
  });
}

export async function bulkDeleteStatus(jobId: string, database: PrismaClient = prisma) {
  const job = await database.generatedGraphicJob.findUnique({
    where: { id: jobId }, select: { id: true, heldCount: true, completedAt: true },
  });
  if (!job) return null;
  const [total, deleted, failed, heldNow] = await Promise.all([
    database.generatedGraphic.count({ where: { jobId } }),
    database.generatedGraphic.count({ where: { jobId, state: "DELETED" } }),
    database.generatedGraphic.count({ where: { jobId, state: { not: "DELETED" }, attempts: { gt: 0 }, menfess: { legalHoldAt: null } } }),
    database.generatedGraphic.count({ where: { jobId, state: { not: "DELETED" }, menfess: { legalHoldAt: { not: null } } } }),
  ]);
  const held = job.heldCount + heldNow;
  return { jobId, total: total + job.heldCount, deleted, held, failed,
    pending: total - deleted - heldNow, completed: job.completedAt !== null };
}

export async function advanceBulkDelete(jobId: string, actorUserId: string, database: PrismaClient = prisma) {
  const job = await database.generatedGraphicJob.findUnique({ where: { id: jobId } });
  if (!job) return null;
  // A completed partial job can be retried after the error backoff. Reuse
  // the same snapshot instead of selecting newer assets into it.
  await reconcileGeneratedGraphics(MAX_BATCH, jobId, actorUserId, database);
  const state = await bulkDeleteStatus(jobId, database);
  if (!state) return null;
  const retryable = await database.generatedGraphic.count({
    where: { jobId, state: { in: ["DELETE_PENDING", "CLEANING"] }, menfess: { legalHoldAt: null },
      OR: [{ lastErrorAt: null }, { lastErrorAt: { lt: new Date(Date.now() - 5 * 60_000) } }] },
  });
  if (!job.completedAt && retryable === 0) {
    await database.$transaction(async (tx) => {
      await tx.generatedGraphicJob.updateMany({ where: { id: jobId, completedAt: null }, data: { completedAt: new Date() } });
      await tx.generatedGraphicAudit.create({ data: {
        jobId, actorUserId, action: "BULK_COMPLETED", detail: {
          deleted: state.deleted, held: state.held, failed: state.failed,
        },
      } });
    });
  }
  return bulkDeleteStatus(jobId, database);
}
