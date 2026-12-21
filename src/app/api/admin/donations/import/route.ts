import { connection } from "next/server";
import { z } from "zod";
import { getAdminAuthorization } from "@/lib/admin-auth";
import { hasSameOrigin } from "@/lib/donations/request-origin";
import { readSmallJson, RequestTooLarge } from "@/lib/donations/read-small-json";
import { loadDonationSecrets } from "@/lib/donations/environment";
import { HistoricalImportError, historicalImportPreview, importHistoricalDonations, parseHistoricalCsv } from "@/lib/donations/historical-import";
import { prisma } from "@/lib/prisma";

const inputSchema = z.object({ csv: z.string().max(128 * 1024), mode: z.enum(["PREVIEW", "IMPORT"]), confirmed: z.boolean().optional() });

export async function POST(request: Request) {
  await connection();
  const headers = { "Cache-Control": "private, no-store" };
  const auth = await getAdminAuthorization(request.headers);
  if (auth.kind !== "authorized") return Response.json({ error: "Tidak diizinkan." }, { status: auth.kind === "unauthenticated" ? 401 : 403, headers });
  if (!hasSameOrigin(request)) return Response.json({ error: "Origin tidak valid." }, { status: 403, headers });
  try {
    const input = inputSchema.parse(await readSmallJson(request, 160 * 1024));
    const rows = parseHistoricalCsv(input.csv);
    if (input.mode === "PREVIEW") return Response.json({ rows: historicalImportPreview(rows), total: rows.length }, { headers });
    if (input.confirmed !== true) return Response.json({ error: "Konfirmasi impor diperlukan." }, { status: 400, headers });
    const { identityKey } = loadDonationSecrets();
    const summary = await importHistoricalDonations(prisma, rows, identityKey);
    return Response.json({ summary }, { headers });
  } catch (error) {
    if (error instanceof RequestTooLarge || error instanceof HistoricalImportError && error.code === "LIMIT") return Response.json({ error: "Berkas terlalu besar atau jumlah baris melampaui batas." }, { status: 413, headers });
    if (error instanceof HistoricalImportError) return Response.json({ error: error.code === "CONFLICT" ? "Konflik dengan transaksi yang sudah ada; tidak ada data diimpor." : "Format CSV tidak valid.", row: error.row }, { status: error.code === "CONFLICT" ? 409 : 400, headers });
    if (error instanceof z.ZodError) return Response.json({ error: "Format permintaan tidak valid." }, { status: 400, headers });
    return Response.json({ error: "Impor gagal; tidak ada transaksi dikonfirmasi." }, { status: 503, headers });
  }
}
