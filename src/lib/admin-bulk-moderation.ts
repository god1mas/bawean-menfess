import "server-only";

import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { moderationWithinTransaction, ModerationError } from "@/lib/admin-moderation";

// An oversized queue fails closed; it is never silently truncated into a batch.
export const MAX_BULK_TARGETS = 1_000;
const TTL_MS = 2 * 60_000;
const snapshotSchema = z.object({
  v: z.literal(1), actor: z.string().uuid(), nonce: z.string().uuid(),
  action: z.enum(["APPROVE", "PUBLISH"]), expires: z.number().int(),
  targets: z.array(z.object({ id: z.string().uuid(), version: z.number().int().nonnegative() }).strict()).max(MAX_BULK_TARGETS),
}).strict();
type Snapshot = z.infer<typeof snapshotSchema>;
export type BulkAction = Snapshot["action"];

export class BulkModerationError extends Error {
  constructor(readonly code: "INVALID_PREVIEW" | "EXPIRED" | "STALE" | "TOO_MANY") { super(code); }
}

function mac(value: string, secret: string) {
  if (Buffer.byteLength(secret) < 32) throw new Error("Bulk moderation signing key unavailable.");
  return createHmac("sha256", secret).update("bawean-bulk-moderation-v1\0").update(value).digest();
}

export function signBulkPreview(snapshot: Snapshot, secret: string) {
  const encoded = Buffer.from(JSON.stringify(snapshot)).toString("base64url");
  return `${encoded}.${mac(encoded, secret).toString("base64url")}`;
}

export function readBulkPreview(token: string, actor: string, secret: string, now = Date.now()): Snapshot {
  if (token.length > 150_000) throw new BulkModerationError("INVALID_PREVIEW");
  const [encoded, signature, extra] = token.split(".");
  if (!encoded || !signature || extra || !/^[A-Za-z0-9_-]+$/u.test(encoded) || !/^[A-Za-z0-9_-]{43}$/u.test(signature)) throw new BulkModerationError("INVALID_PREVIEW");
  const expected = mac(encoded, secret);
  const supplied = Buffer.from(signature, "base64url");
  if (expected.length !== supplied.length || supplied.toString("base64url") !== signature || !timingSafeEqual(expected, supplied)) throw new BulkModerationError("INVALID_PREVIEW");
  let snapshot: Snapshot;
  try { snapshot = snapshotSchema.parse(JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"))); }
  catch { throw new BulkModerationError("INVALID_PREVIEW"); }
  if (snapshot.actor !== actor || new Set(snapshot.targets.map((target) => target.id)).size !== snapshot.targets.length) throw new BulkModerationError("INVALID_PREVIEW");
  if (snapshot.expires <= now || snapshot.expires > now + TTL_MS) throw new BulkModerationError("EXPIRED");
  return snapshot;
}

function auditKey(nonce: string, id: string, secret: string) {
  const hex = mac(`audit:${nonce}:${id}`, secret).toString("hex").slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20)}`;
}

export function createBulkModerationRepository(database: PrismaClient, secret: () => string, now = () => Date.now()) {
  return {
    async preview(action: BulkAction, actor: string) {
      const targets = await database.menfess.findMany({
        where: { status: action === "APPROVE" ? "PENDING" : "APPROVED" },
        orderBy: { id: "asc" }, take: MAX_BULK_TARGETS + 1,
        select: { id: true, version: true },
      });
      if (targets.length > MAX_BULK_TARGETS) throw new BulkModerationError("TOO_MANY");
      const expires = now() + TTL_MS;
      return { action, count: targets.length, expiresAt: new Date(expires).toISOString(),
        token: signBulkPreview({ v: 1, actor, action, nonce: randomUUID(), expires, targets }, secret()) };
    },

    async execute(token: string, actor: string) {
      const key = secret();
      const snapshot = readBulkPreview(token, actor, key, now());
      const ids = snapshot.targets.map((target) => target.id);
      const source = snapshot.action === "APPROVE" ? "PENDING" : "APPROVED";
      const action = snapshot.action === "PUBLISH" ? "MARK_PUBLISHED" : "APPROVE";
      const keys = ids.map((id) => auditKey(snapshot.nonce, id, key));
      return database.$transaction(async (tx) => {
        // Nonblocking transaction lock serializes replicas handling the same token.
        // Contention returns 409; the caller may retry the identical token safely.
        const lock = mac(snapshot.nonce, key).readInt32BE(0);
        const [locked] = await tx.$queryRaw<Array<{ acquired: boolean }>>`
          SELECT pg_catalog.pg_try_advisory_xact_lock(124004, ${lock}::integer) AS acquired
        `;
        if (!locked?.acquired) throw new BulkModerationError("STALE");
        if (snapshot.expires <= now()) throw new BulkModerationError("EXPIRED");
        if (!ids.length) return { action: snapshot.action, count: 0, replayed: false };
        // Lock in stable order. New submissions are not members of this snapshot.
        const current = await tx.$queryRaw<Array<{ id: string; status: string; version: number }>>`
          SELECT id, status, version FROM app_private.menfess
          WHERE id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))}) ORDER BY id FOR UPDATE
        `;
        // Row locks can wait for another transaction. Recheck before any write.
        if (snapshot.expires <= now()) throw new BulkModerationError("EXPIRED");
        const prior = await tx.moderationLog.findMany({
          where: { idempotencyKey: { in: keys }, actorUserId: actor, action },
          select: { menfessId: true },
        });
        if (prior.length === ids.length) return { action: snapshot.action, count: ids.length, replayed: true };
        if (prior.length || current.length !== ids.length || current.some((row, index) => {
          const expected = snapshot.targets[index];
          return !expected || row.id !== expected.id || row.status !== source || row.version !== expected.version;
        })) throw new BulkModerationError("STALE");
        const moderation = moderationWithinTransaction(tx);
        for (const target of snapshot.targets) {
          await moderation.moderate({ id: target.id, actorUserId: actor, action: snapshot.action, expectedVersion: target.version, idempotencyKey: auditKey(snapshot.nonce, target.id, key) });
        }
        return { action: snapshot.action, count: ids.length, replayed: false };
      }, { maxWait: 5_000, timeout: 60_000 });
    },
  };
}

export function isBulkConflict(error: unknown) {
  return error instanceof ModerationError || error instanceof BulkModerationError;
}
