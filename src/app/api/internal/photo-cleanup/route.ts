import { createHash, timingSafeEqual } from "node:crypto";
import { reconcilePhotos } from "@/lib/menfess-photo-service";
import { advanceBulkDelete, generatedGraphicCleanupBacklog, reconcileGeneratedGraphics } from "@/lib/generated-graphic-service";
import { prisma } from "@/lib/prisma";

function authorized(header: string | null) {
  const secret = process.env.CRON_SECRET;
  if (!secret || Buffer.byteLength(secret, "utf8") < 32 || !header?.startsWith("Bearer ")) {
    return false;
  }
  const expected = createHash("sha256").update(secret).digest();
  const supplied = createHash("sha256").update(header.slice(7)).digest();
  return timingSafeEqual(expected, supplied);
}

export async function GET(request: Request) {
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  if (!authorized(request.headers.get("authorization"))) {
    return new Response(null, { status: 401, headers });
  }
  try {
    let expiredConsentDeleted = 0;
    let consentCleanupFailed = false;
    try {
      const rows = await prisma.$queryRaw<Array<{ removed: number }>>`
        SELECT app_private.prune_expired_donation_consent(100) AS removed
      `;
      expiredConsentDeleted = rows[0]?.removed ?? 0;
    } catch (error) {
      consentCleanupFailed = true;
      console.error("[photo-cleanup] Donation consent cleanup failed", {
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
    }
    let photos: Awaited<ReturnType<typeof reconcilePhotos>> | null = null;
    let photoCleanupFailed = false;
    try {
      photos = await reconcilePhotos();
    } catch (error) {
      photoCleanupFailed = true;
      console.error("[photo-cleanup] Photo reconciliation failed", {
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
    }
    // Four bounded global passes drain at most 100 objects; advancing one
    // existing bulk job may process another 25. Backlog remains observable.
    const graphics = { queued: 0, deleted: 0, failed: 0, skipped: 0, processed: 0, passes: 0 };
    for (let pass = 0; pass < 4; pass += 1) {
      const batch = await reconcileGeneratedGraphics();
      graphics.queued += batch.queued;
      graphics.deleted += batch.deleted;
      graphics.failed += batch.failed;
      graphics.skipped += batch.skipped;
      graphics.processed += batch.processed;
      graphics.passes += 1;
      if (batch.queued < 25 && batch.processed < 25) break;
    }
    const openJob = await prisma.generatedGraphicJob.findFirst({
      where: { completedAt: null }, orderBy: { createdAt: "asc" },
      select: { id: true, actorUserId: true },
    });
    const bulk = openJob ? await advanceBulkDelete(openJob.id, openJob.actorUserId) : null;
    const backlog = await generatedGraphicCleanupBacklog();
    return Response.json({ photos, graphics, bulk, backlog, expiredConsentDeleted }, {
      status: consentCleanupFailed || photoCleanupFailed || photos?.failed || graphics.failed || backlog.overdue ? 503 : 200, headers,
    });
  } catch (error) {
    console.error("[photo-cleanup] Reconciliation failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return Response.json({ error: "Cleanup unavailable." }, { status: 503, headers });
  }
}
