import { connection } from "next/server";
import { z } from "zod";
import { getAdminAuthorization } from "@/lib/admin-auth";
import { loadDonationSecrets } from "@/lib/donations/environment";
import { reviewDonationPublication, moderateDonationVisibility } from "@/lib/donations/consent";
import { prisma } from "@/lib/prisma";
import { readSmallJson, RequestTooLarge } from "@/lib/donations/read-small-json";
import { hasSameOrigin } from "@/lib/donations/request-origin";

const schema = z.object({
  saweriaId: z.uuid(),
  action: z.enum(["PUBLIC", "PRIVATE", "REJECT", "HIDE", "UNHIDE"]),
  code: z.string().max(64).optional(),
  dashboardVerified: z.literal(true),
}).refine((value) => value.action === "PUBLIC" || !value.code, { message: "Consent code only applies to publication." });

export async function POST(request: Request) {
  await connection();
  const headers = { "Cache-Control": "private, no-store" };
  const authorization = await getAdminAuthorization(request.headers);
  if (authorization.kind !== "authorized") {
    return Response.json({ error: "Tidak diizinkan." }, { status: authorization.kind === "unauthenticated" ? 401 : 403, headers });
  }
  if (!hasSameOrigin(request)) {
    return Response.json({ error: "Origin tidak valid." }, { status: 403, headers });
  }
  let input: z.infer<typeof schema>;
  try {
    input = schema.parse(await readSmallJson(request));
  } catch (error) {
    return Response.json({ error: error instanceof RequestTooLarge ? "Permintaan terlalu besar." : "Verifikasi dashboard dan data transaksi diperlukan." }, { status: error instanceof RequestTooLarge ? 413 : 400, headers });
  }
  try {
    const outcome = input.action === "PUBLIC" || input.action === "PRIVATE"
      ? await reviewDonationPublication(prisma, {
        ...input, action: input.action, actorUserId: authorization.user.id,
      }, loadDonationSecrets().consentKey)
      : await moderateDonationVisibility(prisma, {
        saweriaId: input.saweriaId, action: input.action, actorUserId: authorization.user.id,
      });
    if (outcome === "NOT_ELIGIBLE") {
      return Response.json({ error: "Transaksi atau persetujuan tidak memenuhi syarat." }, { status: 409, headers });
    }
    return Response.json({ outcome }, { headers });
  } catch {
    return Response.json({ error: "Verifikasi gagal; tidak ada publikasi yang dikonfirmasi." }, { status: 503, headers });
  }
}
