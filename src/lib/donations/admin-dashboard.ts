import "server-only";

import type { PrismaClient, Prisma } from "@/generated/prisma/client";
import { monthStartWib } from "./leaderboard";

const PAGE_SIZE = 20;

export type DonationAdminFilters = {
  page: number;
  search: string;
  period: "all" | "month";
  source: "all" | "SAWERIA_WEBHOOK" | "LEGACY_IMPORT";
  visibility: "all" | "PENDING" | "PUBLIC" | "PRIVATE" | "LEGACY_ANONYMOUS";
};

export function parseDonationAdminFilters(params: URLSearchParams): DonationAdminFilters {
  const rawPage = Number(params.get("page"));
  return {
    page: Number.isSafeInteger(rawPage) && rawPage > 0 && rawPage <= 10000 ? rawPage : 1,
    search: (params.get("q") ?? "").trim().slice(0, 120),
    period: params.get("period") === "month" ? "month" : "all",
    source: params.get("source") === "LEGACY_IMPORT" || params.get("source") === "SAWERIA_WEBHOOK" ? params.get("source") as DonationAdminFilters["source"] : "all",
    visibility: ["PENDING", "PUBLIC", "PRIVATE", "LEGACY_ANONYMOUS"].includes(params.get("visibility") ?? "")
      ? params.get("visibility") as DonationAdminFilters["visibility"] : "all",
  };
}

export async function getDonationAdminDashboard(
  database: Pick<PrismaClient, "donation">,
  filters: DonationAdminFilters,
  now = new Date(),
) {
  const where: Prisma.DonationWhereInput = {
    ...(filters.period === "month" ? { donatedAt: { gte: monthStartWib(now), lte: now } } : {}),
    ...(filters.source !== "all" ? { source: filters.source } : {}),
    ...(filters.visibility !== "all" ? { visibility: filters.visibility } : {}),
    ...(filters.search ? { OR: [
      { displayName: { contains: filters.search, mode: "insensitive" } },
      { source: "SAWERIA_WEBHOOK", donor: { publicId: { contains: filters.search, mode: "insensitive" } } },
      { source: "LEGACY_IMPORT", donor: { legacyPublicId: { contains: filters.search, mode: "insensitive" } } },
    ] } : {}),
  };
  const [count, amount, donors, statusCounts, rows] = await Promise.all([
    database.donation.count({ where }),
    database.donation.aggregate({ where, _sum: { amountRaw: true } }),
    database.donation.groupBy({ by: ["donorId", "source"], where }),
    database.donation.groupBy({ by: ["visibility"], where, _count: { _all: true } }),
    database.donation.findMany({
      where,
      orderBy: [{ donatedAt: "desc" }, { id: "desc" }],
      skip: (filters.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        saweriaId: true, amountRaw: true, displayName: true, message: true,
        source: true, visibility: true, isHidden: true, donatedAt: true, publicationPolicyVersion: true,
        donor: { select: { publicId: true, legacyPublicId: true } },
        consent: { select: { verifiedAt: true, consumedAt: true, expiresAt: true } },
      },
    }),
  ]);
  return {
    stats: {
      amountRaw: amount._sum.amountRaw ?? 0,
      donorCount: donors.length,
      transactionCount: count,
      statuses: Object.fromEntries(statusCounts.map((row) => [row.visibility, row._count._all])),
    },
    page: filters.page,
    pageCount: Math.max(1, Math.ceil(count / PAGE_SIZE)),
    rows: rows.map((row) => ({
      transactionId: row.saweriaId,
      publicId: row.source === "LEGACY_IMPORT" ? (row.donor.legacyPublicId ?? "Belum tersedia") : row.donor.publicId,
      amountRaw: row.amountRaw,
      displayName: row.source === "LEGACY_IMPORT" ? "Hamba Allah" : row.displayName,
      message: row.message,
      source: row.source,
      publicationPolicyVersion: row.publicationPolicyVersion,
      visibility: row.visibility,
      isHidden: row.isHidden,
      donatedAt: row.donatedAt.toISOString(),
      consentStatus: !row.consent ? "NONE" : row.consent.verifiedAt && row.consent.consumedAt ? "VERIFIED" : row.consent.expiresAt <= now ? "EXPIRED" : "PENDING",
    })),
  };
}
