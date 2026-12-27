import { z } from "zod";
import type { AdminAuthorization } from "@/lib/admin-authorization";
import { readJson, validMutationOrigin } from "@/lib/admin-moderation-api";
import { BulkModerationError, isBulkConflict, type createBulkModerationRepository } from "@/lib/admin-bulk-moderation";

const schema = z.discriminatedUnion("phase", [
  z.object({ phase: z.literal("preview"), action: z.enum(["APPROVE", "PUBLISH"]) }).strict(),
  z.object({ phase: z.literal("execute"), token: z.string().min(1).max(150_000) }).strict(),
]);
const headers = { "Cache-Control": "private, no-store, max-age=0", Pragma: "no-cache", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };
const json = (body: unknown, status: number) => Response.json(body, { status, headers });

export function createBulkModerationHandler(dependencies: {
  resolveAuthorization: (headers: Headers) => Promise<AdminAuthorization>;
  repository: ReturnType<typeof createBulkModerationRepository>;
  consumeLimit: (actor: string) => Promise<boolean>;
  scheduleCleanup: () => void;
  baseUrl?: string;
  nodeEnv?: string;
}) {
  return async (request: Request) => {
    if (!validMutationOrigin(request, dependencies)) return json({ error: "Origin permintaan tidak diizinkan." }, 403);
    try {
      const access = await dependencies.resolveAuthorization(request.headers);
      if (access.kind !== "authorized") return json({ error: "Akses admin diperlukan." }, access.kind === "unauthenticated" ? 401 : 403);
      const body = await readJson(request, 160_000);
      if (body.kind !== "json") return json({ error: "Permintaan moderasi tidak valid." }, body.kind === "too-large" ? 413 : body.kind === "unsupported" ? 415 : 400);
      const parsed = schema.safeParse(body.value);
      if (!parsed.success) return json({ error: "Permintaan moderasi tidak valid." }, 400);
      if (!await dependencies.consumeLimit(access.user.id)) return json({ error: "Terlalu banyak permintaan. Tunggu sebentar sebelum mencoba lagi." }, 429);
      if (parsed.data.phase === "preview") return json({ preview: await dependencies.repository.preview(parsed.data.action, access.user.id) }, 200);
      const result = await dependencies.repository.execute(parsed.data.token, access.user.id);
      if (result.action === "PUBLISH" && result.count > 0) {
        try { dependencies.scheduleCleanup(); } catch { console.error("[bulk-moderation] Cleanup scheduling failed"); }
      }
      return json({ result }, 200);
    } catch (error) {
      if (isBulkConflict(error)) {
        const tooMany = error instanceof BulkModerationError && error.code === "TOO_MANY";
        return json({ error: tooMany ? "Antrean terlalu besar untuk satu transaksi aman. Tidak ada kiriman diubah. Gunakan moderasi individual." : "Preview kedaluwarsa, tidak valid, sedang diproses, atau data berubah. Muat ulang dan lakukan preview lagi." }, 409);
      }
      console.error("[bulk-moderation] Request failed", { errorName: error instanceof Error ? error.name : "UnknownError" });
      return json({ error: "Aksi massal belum dapat disimpan. Tidak ada keberhasilan yang dapat dikonfirmasi; ulangi request yang sama atau muat ulang antrean." }, 503);
    }
  };
}
