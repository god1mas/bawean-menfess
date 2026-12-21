import { connection } from "next/server";
import { prisma } from "@/lib/prisma";
import { getDonationLeaderboard } from "@/lib/donations/leaderboard";

export async function GET(request: Request) {
  await connection();
  const url = new URL(request.url);
  const period = url.searchParams.get("period") ?? "all";
  if (period !== "all" && period !== "month") {
    return Response.json({ error: "Periode tidak valid." }, { status: 400 });
  }
  try {
    const result = await getDonationLeaderboard(prisma, period);
    return Response.json(result, { headers: { "Cache-Control": "public, max-age=0, s-maxage=60", "X-Content-Type-Options": "nosniff" } });
  } catch {
    return Response.json({ error: "Data donatur belum tersedia." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
