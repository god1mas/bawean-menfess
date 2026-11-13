import { z } from "zod";

import { getAdminAuthorization } from "@/lib/admin-auth";
import { allowedGraphicOrigin, graphicError, graphicPrivateHeaders, readBoundedGraphicJson } from "@/lib/admin-graphic-http";
import { layoutGraphic, renderGraphicSlide, isGraphicCategory } from "@/lib/instagram-graphic";
import { downloadPhoto } from "@/lib/menfess-photo-service";
import { consumeGraphicRenderLimit } from "@/lib/graphic-render-limit";
import { acquireGraphicRenderSlot } from "@/lib/graphic-render-slot";
import { prisma } from "@/lib/prisma";

type Context = { params: Promise<{ id: string }> };
const requestSchema = z.object({
  draft: z.string().min(1).max(1000),
  expectedVersion: z.number().int().nonnegative(),
  slideIndex: z.number().int().min(0).max(11),
  mode: z.enum(["preview", "download"]),
  photo: z.object({
    show: z.boolean(),
    scale: z.number().min(0.5).max(1),
    horizontal: z.number().min(-1).max(1),
    vertical: z.number().min(-1).max(1),
  }).strict(),
}).strict();

export async function POST(request: Request, { params }: Context) {
  try {
    const access = await getAdminAuthorization(request.headers);
    if (access.kind !== "authorized") {
      return graphicError(access.kind === "unauthenticated" ? "Unauthorized." : "Forbidden.",
        access.kind === "unauthenticated" ? 401 : 403);
    }
    if (!allowedGraphicOrigin(request)) return graphicError("Origin tidak diizinkan.", 403);
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) return graphicError("Kiriman tidak ditemukan.", 404);
    const parsed = requestSchema.safeParse(await readBoundedGraphicJson(request));
    if (!parsed.success || !parsed.data.draft.trim()) return graphicError("Input grafis tidak valid.", 400);
    const input = parsed.data;
    const menfess = await prisma.menfess.findUnique({
      where: { id },
      select: { status: true, version: true, category: { select: { slug: true } }, photo: { select: { state: true } } },
    });
    if (!menfess || !isGraphicCategory(menfess.category.slug)) return graphicError("Kategori kiriman tidak didukung.", 404);
    if (menfess.version !== input.expectedVersion) return graphicError("Kiriman berubah; muat ulang detail.", 409);
    if (!["PENDING", "APPROVED"].includes(menfess.status)) return graphicError("Kiriman tidak dapat dibuatkan grafis.", 409);
    if (input.mode === "download" && menfess.status !== "APPROVED") {
      return graphicError("Setujui kiriman sebelum mengunduh grafis.", 409);
    }
    if (!await consumeGraphicRenderLimit(access.user.id)) {
      return graphicError("Batas pembuatan grafis sementara tercapai. Coba lagi nanti.", 429);
    }
    let photo: Buffer | null = null;
    if (menfess.photo?.state === "ATTACHED" && input.photo.show) {
      const source = await downloadPhoto(id);
      if (!source) return graphicError("Foto sumber tidak tersedia; grafis belum dibuat.", 409);
      photo = Buffer.from(source.bytes);
    } else if (menfess.photo?.state === "ATTACHED" && !input.photo.show) {
      // The editor explicitly requested a text-only draft.
    } else if (menfess.photo) {
      return graphicError("Foto sumber sedang diproses atau tidak tersedia.", 409);
    }
    const releaseRenderSlot = acquireGraphicRenderSlot();
    if (!releaseRenderSlot) return graphicError("Generator sedang sibuk. Coba lagi.", 429);
    try {
      const layout = await layoutGraphic({ category: menfess.category.slug, message: input.draft, photo, photoOptions: input.photo });
      if (input.slideIndex >= layout.slides.length) return graphicError("Nomor slide tidak tersedia.", 400);
      const png = await renderGraphicSlide({ layout, index: input.slideIndex, photo });
      return new Response(Uint8Array.from(png), {
        status: 200,
        headers: {
          ...graphicPrivateHeaders,
          "Content-Type": "image/png",
          "X-Graphic-Slide-Count": String(layout.slides.length),
          "X-Graphic-Photo": photo ? "included" : menfess.photo ? "hidden" : "none",
          "Content-Disposition": `${input.mode === "download" ? "attachment" : "inline"}; filename="menfess-${id}-slide-${input.slideIndex + 1}.png"`,
        },
      });
    } finally {
      releaseRenderSlot();
    }
  } catch (error) {
    console.error("[admin-graphic] Generation failed", { errorName: error instanceof Error ? error.name : "UnknownError" });
    return graphicError("Grafis belum dapat dibuat. Coba lagi.", 503);
  }
}
