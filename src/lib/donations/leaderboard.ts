import "server-only";

import type { PrismaClient } from "@/generated/prisma/client";

export type LeaderboardPeriod = "all" | "month";

type RankedRow = {
  donor_id: string;
  name: string;
  total: bigint;
  first_reached_at: Date;
};
type StatsRow = { total: bigint; donation_count: bigint; donor_count: bigint };
type RecentRow = { name: string; amount: number; donated_at: Date };

export function monthStartWib(now = new Date()): Date {
  const wib = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return new Date(Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth(), 1) - 7 * 60 * 60 * 1000);
}

function safeAmount(value: bigint): number {
  const amount = Number(value);
  if (!Number.isSafeInteger(amount)) throw new Error("Donation total exceeds safe JSON integer range.");
  return amount;
}

export async function getDonationLeaderboard(
  database: Pick<PrismaClient, "$queryRaw">,
  period: LeaderboardPeriod,
  now = new Date(),
) {
  const from = period === "month" ? monthStartWib(now) : null;
  const [ranked, stats, recent] = await Promise.all([
    database.$queryRaw<RankedRow[]>`
      WITH eligible AS (
        SELECT d.donor_id, (d.source = 'LEGACY_IMPORT') AS legacy, d.id, d.amount_raw, d.donated_at,
          CASE WHEN d.source = 'LEGACY_IMPORT' THEN 'Hamba Allah' ELSE d.display_name END AS public_name
        FROM app_private.donation d
        JOIN app_private.donor r ON r.id = d.donor_id
        WHERE d.visibility IN ('PUBLIC', 'LEGACY_ANONYMOUS')
          AND NOT d.is_hidden AND NOT r.is_hidden
          AND (${from}::timestamptz IS NULL OR d.donated_at >= ${from}::timestamptz)
          AND d.donated_at <= ${now}::timestamptz
      )
      SELECT donor_id, SUM(amount_raw)::bigint AS total,
        MAX(donated_at) AS first_reached_at,
        (ARRAY_AGG(public_name ORDER BY donated_at DESC, id DESC))[1] AS name
      FROM eligible GROUP BY donor_id, legacy
      ORDER BY total DESC, first_reached_at ASC, donor_id ASC, legacy ASC LIMIT 10
    `,
    database.$queryRaw<StatsRow[]>`
      SELECT COALESCE(SUM(d.amount_raw), 0)::bigint AS total,
        COUNT(*)::bigint AS donation_count,
        COUNT(DISTINCT (d.donor_id, d.source = 'LEGACY_IMPORT'))::bigint AS donor_count
      FROM app_private.donation d
      JOIN app_private.donor r ON r.id = d.donor_id
      WHERE d.visibility IN ('PUBLIC', 'LEGACY_ANONYMOUS')
        AND NOT d.is_hidden AND NOT r.is_hidden
        AND (${from}::timestamptz IS NULL OR d.donated_at >= ${from}::timestamptz)
        AND d.donated_at <= ${now}::timestamptz
    `,
    database.$queryRaw<RecentRow[]>`
      SELECT CASE WHEN d.source = 'LEGACY_IMPORT' THEN 'Hamba Allah' ELSE d.display_name END AS name,
        d.amount_raw AS amount, d.donated_at
      FROM app_private.donation d
      JOIN app_private.donor r ON r.id = d.donor_id
      WHERE d.visibility IN ('PUBLIC', 'LEGACY_ANONYMOUS')
        AND NOT d.is_hidden AND NOT r.is_hidden
        AND (${from}::timestamptz IS NULL OR d.donated_at >= ${from}::timestamptz)
        AND d.donated_at <= ${now}::timestamptz
      ORDER BY d.donated_at DESC, d.id DESC LIMIT 5
    `,
  ]);

  const top10 = ranked.map((row, index) => ({
    rank: index + 1,
    name: row.name,
    total: safeAmount(row.total),
  }));
  return {
    period,
    month: period === "month" ? new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", month: "long", year: "numeric" }).format(now) : null,
    top3: top10.slice(0, 3),
    top10,
    stats: {
      total: safeAmount(stats[0]?.total ?? BigInt(0)),
      donationCount: safeAmount(stats[0]?.donation_count ?? BigInt(0)),
      donorCount: safeAmount(stats[0]?.donor_count ?? BigInt(0)),
    },
    recent: recent.map((row) => ({ name: row.name, amount: row.amount, donatedAt: row.donated_at.toISOString() })),
  };
}
