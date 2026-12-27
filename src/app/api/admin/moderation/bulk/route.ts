import { after } from "next/server";
import { createHmac } from "node:crypto";
import { createBulkModerationRepository } from "@/lib/admin-bulk-moderation";
import { createBulkModerationHandler } from "@/lib/admin-bulk-moderation-api";
import { getAdminAuthorization } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";
import { reconcilePhotos } from "@/lib/menfess-photo-service";

export const maxDuration = 90;
function signingKey() {
  const key = process.env.BETTER_AUTH_SECRET;
  if (!key || Buffer.byteLength(key) < 32) throw new Error("Bulk signing key unavailable.");
  return key;
}

export const POST = createBulkModerationHandler({
  resolveAuthorization: getAdminAuthorization,
  repository: createBulkModerationRepository(prisma, signingKey),
  consumeLimit: async (actor) => {
    // Dedicated domain-separated identity, using the existing distributed
    // tracking counter policy. No public visitor or login counter is shared.
    const digest = createHmac("sha256", signingKey()).update(`bulk-moderation-rate-v1:${actor}`).digest();
    const [row] = await prisma.$queryRaw<Array<{ allowed: boolean }>>`
      SELECT allowed FROM app_private.consume_rate_limit('tracking', ${digest}, 1::smallint)
    `;
    if (!row) throw new Error("Bulk rate limiter unavailable.");
    return row.allowed;
  },
  scheduleCleanup: () => after(async () => {
    try { await reconcilePhotos(); }
    catch { console.error("[bulk-moderation] Deferred photo cleanup failed"); }
  }),
  baseUrl: process.env.BETTER_AUTH_URL,
  nodeEnv: process.env.NODE_ENV,
});
