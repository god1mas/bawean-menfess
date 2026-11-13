import { z } from "zod";
import { getAdminAuthorization } from "@/lib/admin-auth";
import { allowedGraphicOrigin, graphicError, graphicPrivateHeaders, readBoundedGraphicJson } from "@/lib/admin-graphic-http";
import { advanceBulkDelete, bulkDeleteStatus, GraphicConflict, startBulkDelete } from "@/lib/generated-graphic-service";
import { generatedGraphicPersistenceEnabled } from "@/lib/generated-graphic-feature";

const inputSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start"), confirmation: z.literal("HAPUS SEMUA PNG") }).strict(),
  z.object({ action: z.literal("advance"), jobId: z.uuid() }).strict(),
]);

export async function GET(request: Request) {
  const access = await getAdminAuthorization(request.headers);
  if (access.kind !== "authorized") return graphicError("Unauthorized.", access.kind === "unauthenticated" ? 401 : 403);
  const jobId = new URL(request.url).searchParams.get("jobId");
  if (!jobId || !z.uuid().safeParse(jobId).success) return graphicError("Job tidak valid.", 400);
  const status = await bulkDeleteStatus(jobId);
  return status ? Response.json(status, { headers: graphicPrivateHeaders }) : graphicError("Job tidak ditemukan.", 404);
}

export async function POST(request: Request) {
  const access = await getAdminAuthorization(request.headers);
  if (access.kind !== "authorized") return graphicError("Unauthorized.", access.kind === "unauthenticated" ? 401 : 403);
  if (!generatedGraphicPersistenceEnabled()) return graphicError("Bulk Delete belum diaktifkan.", 503);
  if (!allowedGraphicOrigin(request)) return graphicError("Origin tidak diizinkan.", 403);
  const input = inputSchema.safeParse(await readBoundedGraphicJson(request, 512));
  if (!input.success) return graphicError("Konfirmasi penghapusan tidak valid.", 400);
  try {
    if (input.data.action === "start") {
      const job = await startBulkDelete(access.user.id);
      return Response.json(job, { status: 201, headers: graphicPrivateHeaders });
    }
    const status = await advanceBulkDelete(input.data.jobId, access.user.id);
    return status ? Response.json(status, { headers: graphicPrivateHeaders }) : graphicError("Job tidak ditemukan.", 404);
  } catch (error) {
    if (error instanceof GraphicConflict) return graphicError(error.message, 409);
    console.error("[generated-graphic] Bulk deletion failed", { errorName: error instanceof Error ? error.name : "UnknownError" });
    return graphicError("Bulk Delete belum dapat diproses; coba lagi tanpa membuat job baru.", 503);
  }
}
