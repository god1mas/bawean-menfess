import { describe, expect, it, vi } from "vitest";
import { getDonationAdminDashboard, parseDonationAdminFilters } from "../../src/lib/donations/admin-dashboard";

describe("admin donation dashboard", () => {
  it("bounds filters and page input", () => {
    expect(parseDonationAdminFilters(new URLSearchParams("page=-2&source=invalid&visibility=PUBLIC&q=%20Nama%20"))).toEqual({
      page: 1, source: "all", visibility: "PUBLIC", search: "Nama", period: "all",
    });
  });

  it("selects only safe admin fields and never serializes identity or proof digests", async () => {
    const findMany = vi.fn().mockResolvedValue([{
      saweriaId: "tx-1", amountRaw: 5000, displayName: "Rahasia", message: "Pesan privat",
      source: "LEGACY_IMPORT", visibility: "LEGACY_ANONYMOUS", isHidden: false, publicationPolicyVersion: 1,
      donatedAt: new Date("2026-12-21T00:00:00Z"), donor: { publicId: "BM-1", legacyPublicId: "BL-1", identityHash: "never" },
      consent: null,
    }]);
    const database = { donation: {
      count: vi.fn().mockResolvedValue(1),
      aggregate: vi.fn().mockResolvedValue({ _sum: { amountRaw: 5000 } }),
      groupBy: vi.fn().mockResolvedValueOnce([{ donorId: "internal" }]).mockResolvedValueOnce([{ visibility: "LEGACY_ANONYMOUS", _count: { _all: 1 } }]),
      findMany,
    } };
    const result = await getDonationAdminDashboard(database as never, parseDonationAdminFilters(new URLSearchParams()));
    expect(result.rows[0]?.displayName).toBe("Hamba Allah");
    expect(result.rows[0]?.publicId).toBe("BL-1");
    expect(result.rows[0]?.publicationPolicyVersion).toBe(1);
    expect(JSON.stringify(result)).not.toContain("identityHash");
    expect(JSON.stringify(result)).not.toContain("never");
    expect(findMany.mock.calls[0]?.[0]?.select).toEqual({
      saweriaId: true, amountRaw: true, displayName: true, message: true,
      source: true, visibility: true, isHidden: true, donatedAt: true, publicationPolicyVersion: true,
      donor: { select: { publicId: true, legacyPublicId: true } },
      consent: { select: { verifiedAt: true, consumedAt: true, expiresAt: true } },
    });
  });
});
