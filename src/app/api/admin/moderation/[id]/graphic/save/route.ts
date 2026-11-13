import { z } from "zod";
import { getAdminAuthorization } from "@/lib/admin-auth";
import { allowedGraphicOrigin, graphicError, graphicPrivateHeaders, readBoundedGraphicJson } from "@/lib/admin-graphic-http";
import { consumeGraphicRenderLimit } from "@/lib/graphic-render-limit";
import { acquireGraphicRenderSlot } from "@/lib/graphic-render-slot";
import { isGraphicCategory, layoutGraphic, renderGraphicSlide } from "@/lib/instagram-graphic";
import { downloadPhoto } from "@/lib/menfess-photo-service";
import { GraphicConflict, listSavedGraphics, saveGeneratedSlides } from "@/lib/generated-graphic-service";
import { generatedGraphicPersistenceEnabled } from "@/lib/generated-graphic-feature";
import { prisma } from "@/lib/prisma";

type Context = { params: Promise<{ id: string }> };
const schema = z.object({
  draft: z.string().min(1).max(1000),
  expectedVersion: z.number().int().nonnegative(),
  photo: z.object({
    show: z.boolean(), scale: z.number().min(0.5).max(1),
    horizontal: z.number().min(-1).max(1), vertical: z.number().min(-1).max(1),
  }).strict(),
}).strict();

export async function GET(request: Request, { params }: Context) {
  const access = await getAdminAuthorization(request.headers);
  if (access.kind !== "authorized") return graphicError("Unauthorized.", access.kind === "unauthenticated" ? 401 : 403);
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return graphicError("Kiriman tidak ditemukan.", 404);
  try {
    return Response.json({ items: await listSavedGraphics(id) }, { headers: graphicPrivateHeaders });
  } catch {
    return graphicError("Daftar grafis belum tersedia.", 503);
  }
}

export async function POST(request: Request, { params }: Context) {
  const access = await getAdminAuthorization(request.headers);
  if (access.kind !== "authorized") return graphicError("Unauthorized.", access.kind === "unauthenticated" ? 401 : 403);
  if (!generatedGraphicPersistenceEnabled()) return graphicError("Penyimpanan PNG belum diaktifkan.", 503);
  if (!allowedGraphicOrigin(request)) return graphicError("Origin tidak diizinkan.", 403);
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return graphicError("Kiriman tidak ditemukan.", 404);
  const parsed = schema.safeParse(await readBoundedGraphicJson(request));
  if (!parsed.success || !parsed.data.draft.trim()) return graphicError("Input grafis tidak valid.", 400);
  try {
    const menfess = await prisma.menfess.findUnique({
      where: { id },
      select: { status: true, version: true, category: { select: { slug: true } }, photo: { select: { state: true } } },
    });
    if (!menfess || !isGraphicCategory(menfess.category.slug)) return graphicError("Kiriman tidak ditemukan.", 404);
    if (menfess.status !== "APPROVED" || menfess.version !== parsed.data.expectedVersion) {
      return graphicError("Kiriman berubah atau belum disetujui.", 409);
    }
    if (!await consumeGraphicRenderLimit(access.user.id)) return graphicError("Batas pembuatan grafis tercapai.", 429);
    let photo: Buffer | null = null;
    if (menfess.photo?.state === "ATTACHED" && parsed.data.photo.show) {
      const source = await downloadPhoto(id);
      if (!source) return graphicError("Foto sumber tidak tersedia.", 409);
      photo = Buffer.from(source.bytes);
    } else if (menfess.photo && menfess.photo.state !== "ATTACHED") {
      return graphicError("Foto sumber sedang diproses atau tidak tersedia.", 409);
    }
    const releaseRenderSlot = acquireGraphicRenderSlot();
    if (!releaseRenderSlot) return graphicError("Generator sedang sibuk. Coba lagi.", 429);
    try {
      const layout = await layoutGraphic({
        category: menfess.category.slug, message: parsed.data.draft,
        photo, photoOptions: parsed.data.photo,
      });
      const slides: Buffer[] = [];
      for (let index = 0; index < layout.slides.length; index += 1) {
        slides.push(await renderGraphicSlide({ layout, index, photo }));
      }
      const saved = await saveGeneratedSlides({
        menfessId: id, actorUserId: access.user.id,
        expectedVersion: parsed.data.expectedVersion, slides,
      });
      return Response.json(saved, { status: 201, headers: graphicPrivateHeaders });
    } finally {
      releaseRenderSlot();
    }
  } catch (error) {
    if (error instanceof GraphicConflict) return graphicError(error.message, 409);
    console.error("[generated-graphic] Save failed", { errorName: error instanceof Error ? error.name : "UnknownError" });
    return graphicError("Grafis gagal disimpan. Penghapusan parsial akan dicoba ulang.", 503);
  }
}
