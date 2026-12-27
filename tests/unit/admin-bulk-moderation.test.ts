import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { BulkModerationError, createBulkModerationRepository, MAX_BULK_TARGETS, readBulkPreview, signBulkPreview } from "../../src/lib/admin-bulk-moderation";
import type { PrismaClient } from "../../src/generated/prisma/client";
import { createBulkModerationHandler } from "../../src/lib/admin-bulk-moderation-api";

const secret = "synthetic-bulk-signing-key-32-bytes-long";
const actor = randomUUID();
const now = Date.now();
const snapshot = { v: 1 as const, actor, nonce: randomUUID(), action: "APPROVE" as const, expires: now + 120_000, targets: [{ id: randomUUID(), version: 0 }] };

describe("bulk preview security", () => {
  it("fails closed instead of truncating an oversized queue", async () => {
    const findMany = vi.fn().mockResolvedValue(Array.from({ length: MAX_BULK_TARGETS + 1 }, () => ({ id: randomUUID(), version: 0 })));
    const database = { menfess: { findMany } } as unknown as PrismaClient;
    await expect(createBulkModerationRepository(database, () => secret).preview("APPROVE", actor)).rejects.toThrow("TOO_MANY");
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { status: "PENDING" }, take: MAX_BULK_TARGETS + 1 }));
  });
  it("binds exact targets, action and actor with a short expiration", () => {
    const token = signBulkPreview(snapshot, secret);
    expect(readBulkPreview(token, actor, secret, now)).toEqual(snapshot);
    expect(() => readBulkPreview(token, randomUUID(), secret, now)).toThrow("INVALID_PREVIEW");
    expect(() => readBulkPreview(token, actor, secret, snapshot.expires)).toThrow("EXPIRED");
    expect(() => readBulkPreview(`${token}tampered`, actor, secret, now)).toThrow("INVALID_PREVIEW");
    expect(() => readBulkPreview(signBulkPreview({ ...snapshot, action: "PUBLISH" }, secret), actor, "different-key-at-least-32-bytes-long", now)).toThrow("INVALID_PREVIEW");
  });
  it("rejects duplicate targets, excessive duration, malformed tokens and short signing keys", () => {
    expect(() => readBulkPreview(signBulkPreview({ ...snapshot, targets: [...snapshot.targets, ...snapshot.targets] }, secret), actor, secret, now)).toThrow("INVALID_PREVIEW");
    expect(() => readBulkPreview(signBulkPreview({ ...snapshot, expires: now + 120_001 }, secret), actor, secret, now)).toThrow("EXPIRED");
    expect(() => readBulkPreview("bad.token.extra", actor, secret, now)).toThrow("INVALID_PREVIEW");
    expect(() => signBulkPreview(snapshot, "short")).toThrow();
  });
});

function setup(kind: "authorized" | "unauthenticated" | "forbidden" = "authorized") {
  const repository = {
    preview: vi.fn().mockResolvedValue({ action: "APPROVE", count: 2, token: "signed", expiresAt: new Date(now + 120_000).toISOString() }),
    execute: vi.fn().mockResolvedValue({ action: "PUBLISH", count: 2, replayed: false }),
  };
  const consumeLimit = vi.fn().mockResolvedValue(true);
  const scheduleCleanup = vi.fn();
  const handler = createBulkModerationHandler({ repository, consumeLimit, scheduleCleanup, resolveAuthorization: async () => kind === "authorized" ? { kind, user: { id: actor, name: "Synthetic Admin" } } : { kind }, baseUrl: "https://example.test", nodeEnv: "production" });
  return { handler, repository, consumeLimit, scheduleCleanup };
}
function req(body: unknown, origin = "https://example.test") {
  return new Request("https://example.test/api/admin/moderation/bulk", { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });
}

describe("bulk API boundaries", () => {
  it("reports expired/stale preview and schedules no cleanup when execution fails", async () => {
    const s = setup();
    s.repository.execute.mockRejectedValue(new BulkModerationError("STALE"));
    expect((await s.handler(req({ phase: "execute", token: "signed" }))).status).toBe(409);
    expect(s.scheduleCleanup).not.toHaveBeenCalled();
  });
  it.each(["unauthenticated", "forbidden"] as const)("rejects %s without querying or mutating targets", async (kind) => {
    const s = setup(kind);
    expect((await s.handler(req({ phase: "preview", action: "APPROVE" }))).status).toBe(kind === "unauthenticated" ? 401 : 403);
    expect(s.repository.preview).not.toHaveBeenCalled();
    expect(s.consumeLimit).not.toHaveBeenCalled();
  });
  it("rejects CSRF, arbitrary IDs/actions, oversized bodies and exhausted limits", async () => {
    const s = setup();
    expect((await s.handler(req({ phase: "execute", token: "signed" }, "https://evil.test"))).status).toBe(403);
    expect((await s.handler(req({ phase: "preview", action: "REJECT" }))).status).toBe(400);
    expect((await s.handler(req({ phase: "execute", token: "signed", targets: [randomUUID()] }))).status).toBe(400);
    expect((await s.handler(req({ phase: "execute", token: "a".repeat(160_001) }))).status).toBe(413);
    s.consumeLimit.mockResolvedValue(false);
    expect((await s.handler(req({ phase: "preview", action: "APPROVE" }))).status).toBe(429);
    expect(s.repository.execute).not.toHaveBeenCalled();
  });
  it("previews without execution, reports committed count and schedules cleanup afterward", async () => {
    const s = setup();
    expect((await s.handler(req({ phase: "preview", action: "APPROVE" }))).status).toBe(200);
    expect(s.repository.execute).not.toHaveBeenCalled();
    const response = await s.handler(req({ phase: "execute", token: "signed" }));
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toEqual({ result: { action: "PUBLISH", count: 2, replayed: false } });
    expect(s.repository.execute).toHaveBeenCalledWith("signed", actor);
    expect(s.scheduleCleanup).toHaveBeenCalledOnce();
  });
});
