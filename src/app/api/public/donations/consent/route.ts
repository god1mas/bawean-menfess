import { connection } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { createRateLimitIdentifier } from "@/lib/public-api/security";
import { issueDonationConsent } from "@/lib/donations/consent";
import { loadDonationSecrets } from "@/lib/donations/environment";
import { readSmallJson, RequestTooLarge } from "@/lib/donations/read-small-json";
import { hasSameOrigin } from "@/lib/donations/request-origin";

const inputSchema = z.object({ email: z.email().max(254) });

export async function POST(request: Request) {
  await connection();
  const headers = { "Cache-Control": "no-store" };
  if (!hasSameOrigin(request)) {
    return Response.json({ error: "Origin tidak valid." }, { status: 403, headers });
  }
  let input: z.infer<typeof inputSchema>;
  try {
    input = inputSchema.parse(await readSmallJson(request));
  } catch (error) {
    return Response.json({ error: error instanceof RequestTooLarge ? "Permintaan terlalu besar." : "Email tidak valid." }, { status: error instanceof RequestTooLarge ? 413 : 400, headers });
  }
  try {
    const identifier = createRateLimitIdentifier(request, "donation-consent");
    const rows = await prisma.$queryRaw<Array<{ allowed: boolean; retry_after_seconds: number }>>`
      SELECT * FROM app_private.consume_rate_limit(
        'donation-consent', ${Uint8Array.from(identifier.digest)}::bytea, ${identifier.keyVersion}::smallint
      )`;
    if (!rows[0]?.allowed) {
      return Response.json({ error: "Terlalu banyak permintaan. Coba lagi nanti." }, {
        status: 429, headers: { ...headers, "Retry-After": String(rows[0]?.retry_after_seconds ?? 3600) },
      });
    }
    const { identityKey, consentKey } = loadDonationSecrets();
    const result = await issueDonationConsent(prisma, input.email, identityKey, consentKey);
    return Response.json(result, { status: 201, headers });
  } catch {
    return Response.json({ error: "Kode persetujuan belum tersedia." }, { status: 503, headers });
  }
}
