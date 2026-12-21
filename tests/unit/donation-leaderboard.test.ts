import { describe, expect, it, vi } from "vitest";
import { getDonationLeaderboard, monthStartWib } from "../../src/lib/donations/leaderboard";

describe("public donor ranking", () => {
  it("uses Jakarta month boundaries, including UTC date changes", () => {
    expect(monthStartWib(new Date("2026-12-31T18:00:00Z")).toISOString()).toBe("2026-12-31T17:00:00.000Z");
    expect(monthStartWib(new Date("2026-12-31T16:59:59Z")).toISOString()).toBe("2026-11-30T17:00:00.000Z");
  });

  it("returns only approved public fields, with stable ranking order supplied by SQL", async () => {
    const query = vi.fn().mockResolvedValueOnce([
      { donor_id: "internal-1", name: "A", total: BigInt(5000), first_reached_at: new Date() },
      { donor_id: "internal-2", name: "Hamba Allah", total: BigInt(4000), first_reached_at: new Date() },
    ]).mockResolvedValueOnce([{ total: BigInt(9000), donation_count: BigInt(2), donor_count: BigInt(2) }])
      .mockResolvedValueOnce([{ name: "A", amount: 5000, donated_at: new Date("2026-12-21T00:00:00Z") }]);
    const result = await getDonationLeaderboard({ $queryRaw: query } as never, "all");
    expect(result.top3).toEqual([{ rank: 1, name: "A", total: 5000 }, { rank: 2, name: "Hamba Allah", total: 4000 }]);
    expect(result.stats).toEqual({ total: 9000, donationCount: 2, donorCount: 2 });
    expect(JSON.stringify(result)).not.toMatch(/internal-1|donor_id|email|identityHash|message|saweriaId/iu);
    expect(query).toHaveBeenCalledTimes(3);
  });
});
