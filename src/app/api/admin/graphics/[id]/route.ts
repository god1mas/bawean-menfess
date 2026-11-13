import { z } from "zod";
import { getAdminAuthorization } from "@/lib/admin-auth";
import { allowedGraphicOrigin, graphicError, graphicPrivateHeaders } from "@/lib/admin-graphic-http";
import { downloadSavedGraphic, queueGeneratedGraphic, reconcileGeneratedGraphics } from "@/lib/generated-graphic-service";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context) {
  const access = await getAdminAuthorization(request.headers);
  if (access.kind !== "authorized") return graphicError("Unauthorized.", access.kind === "unauthenticated" ? 401 : 403);
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return graphicError("Grafis tidak ditemukan.", 404);
  try {
    const bytes = await downloadSavedGraphic(id);
    if (!bytes) return graphicError("Grafis tidak tersedia.", 404);
    return new Response(Uint8Array.from(bytes), { headers: {
      ...graphicPrivateHeaders, "Content-Type": "image/png",
      "Content-Disposition": `attachment; filename="menfess-${id}.png"`,
    } });
  } catch { return graphicError("Grafis belum dapat diunduh.", 503); }
}

export async function DELETE(request: Request, { params }: Context) {
  const access = await getAdminAuthorization(request.headers);
  if (access.kind !== "authorized") return graphicError("Unauthorized.", access.kind === "unauthenticated" ? 401 : 403);
  if (!allowedGraphicOrigin(request)) return graphicError("Origin tidak diizinkan.", 403);
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return graphicError("Grafis tidak ditemukan.", 404);
  try {
    const outcome = await queueGeneratedGraphic(id, access.user.id);
    if (outcome === "missing") return graphicError("Grafis tidak ditemukan.", 404);
    if (outcome === "held") return graphicError("Aset dalam legal hold tidak dapat dihapus.", 409);
    if (outcome === "queued") await reconcileGeneratedGraphics(1);
    return Response.json({ outcome }, { headers: graphicPrivateHeaders });
  } catch { return graphicError("Penghapusan belum dapat diproses.", 503); }
}
