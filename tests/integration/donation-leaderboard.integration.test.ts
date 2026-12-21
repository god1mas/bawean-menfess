import { randomBytes, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { issueDonationConsent, reviewDonationPublication } from "../../src/lib/donations/consent";
import { getDonationLeaderboard } from "../../src/lib/donations/leaderboard";

const url = process.env.DATABASE_URL;
if (!url || new URL(url).hostname !== "127.0.0.1" || new URL(url).pathname !== "/bawean_d1_test" || new URL(url).username !== "bawean_app") {
  throw new Error("Disposable PostgreSQL runtime database required.");
}
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url, ssl: false, max: 4 }, { schema: "app_private" }) });
const ownerUrl = process.env.POSTGRES_TEST_OWNER_URL;
if (!ownerUrl || new URL(ownerUrl).hostname !== "127.0.0.1" || new URL(ownerUrl).pathname !== "/bawean_d1_test") throw new Error("Disposable PostgreSQL owner database required.");
const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: ownerUrl, ssl: false, max: 2 }, { schema: "app_private" }) });
afterAll(() => Promise.all([db.$disconnect(), owner.$disconnect()]));

const identityKey = Buffer.alloc(32, 51);
const consentKey = Buffer.alloc(32, 52);
async function adminFixture() {
  return owner.user.create({ data: { name: "Donation Test Admin", email: `donation-admin-${randomUUID()}@example.invalid`, role: "admin" } });
}

describe("donation publication on isolated PostgreSQL 17", () => {
  it("uses WIB monthly boundaries and deterministic tie order for legacy anonymity", async () => {
    const start = new Date("2026-12-31T17:00:00Z");
    const before = new Date("2026-12-31T16:59:59Z");
    const first = await db.donor.create({ data: { publicId: `BM-${randomUUID()}`, displayName: "Hamba Allah" } });
    const second = await db.donor.create({ data: { publicId: `BM-${randomUUID()}`, displayName: "Hamba Allah" } });
    await db.donation.create({ data: { donorId: first.id, saweriaId: randomUUID(), amountRaw: 100000000, displayName: "Hamba Allah", source: "LEGACY_IMPORT", visibility: "LEGACY_ANONYMOUS", donatedAt: before } });
    await db.donation.create({ data: { donorId: second.id, saweriaId: randomUUID(), amountRaw: 100000000, displayName: "Hamba Allah", source: "LEGACY_IMPORT", visibility: "LEGACY_ANONYMOUS", donatedAt: start } });
    const month = await getDonationLeaderboard(db, "month", new Date("2027-01-01T00:01:00Z"));
    expect(month.top10.filter((row) => row.total === 100000000)).toHaveLength(1);
    expect(month.top10.find((row) => row.total === 100000000)?.name).toBe("Hamba Allah");
    const all = await getDonationLeaderboard(db, "all", new Date("2027-01-01T00:01:00Z"));
    expect(all.top10.filter((row) => row.total === 100000000)).toHaveLength(2);
  });

  it("aggregates only eligible public gifts and hides private fields", async () => {
    const email = `leader-${randomUUID()}@example.invalid`;
    const issued = await issueDonationConsent(db, email, identityKey, consentKey);
    const consent = await db.donationConsent.findFirstOrThrow({ where: { expiresAt: issued.expiresAt }, orderBy: { createdAt: "desc" } });
    const donor = await db.donor.create({ data: { publicId: `BM-${randomUUID()}`, identityHash: consent.identityHash, identityKeyVersion: 1, displayName: "Hamba Allah" } });
    const donation = await db.donation.create({ data: { donorId: donor.id, saweriaId: randomUUID(), amountRaw: 12345, displayName: "Donatur Uji", message: "pesan privat", source: "SAWERIA_WEBHOOK", donatedAt: new Date() } });
    const pending = await getDonationLeaderboard(db, "all");
    expect(JSON.stringify(pending)).not.toContain("Donatur Uji");
    const user = await adminFixture();
    expect(await reviewDonationPublication(db, { saweriaId: donation.saweriaId, code: issued.code, action: "PUBLIC", actorUserId: user.id }, consentKey)).toBe("APPROVED");
    const board = await getDonationLeaderboard(db, "all");
    expect(board.top10).toContainEqual(expect.objectContaining({ name: "Donatur Uji", total: 12345 }));
    expect(board.recent).toContainEqual(expect.objectContaining({ name: "Donatur Uji", amount: 12345 }));
    expect(JSON.stringify(board)).not.toMatch(/pesan privat|example.invalid|identityHash|saweriaId|BMCONSENT/iu);
    expect(await db.donationPublicationAudit.count({ where: { donationId: donation.id, action: "PUBLIC" } })).toBe(1);
    expect(await reviewDonationPublication(db, { saweriaId: donation.saweriaId, code: issued.code, action: "PUBLIC", actorUserId: user.id }, consentKey)).toBe("NOT_ELIGIBLE");
  });

  it("rejects unverified proof and direct audit modifications", async () => {
    const donor = await db.donor.create({ data: { publicId: `BM-${randomUUID()}`, displayName: "Hamba Allah" } });
    const donation = await db.donation.create({ data: { donorId: donor.id, saweriaId: randomUUID(), amountRaw: 777, displayName: "Private", source: "SAWERIA_WEBHOOK", donatedAt: new Date() } });
    const user = await adminFixture();
    expect(await reviewDonationPublication(db, { saweriaId: donation.saweriaId, code: `BMCONSENT-${randomBytes(32).toString("base64url")}`, action: "PUBLIC", actorUserId: user.id }, consentKey)).toBe("NOT_ELIGIBLE");
    expect(await reviewDonationPublication(db, { saweriaId: donation.saweriaId, action: "PRIVATE", actorUserId: user.id }, consentKey)).toBe("PRIVATE");
    expect((await getDonationLeaderboard(db, "all")).top10.every((row) => row.name !== "Private")).toBe(true);
    const audit = await db.donationPublicationAudit.findFirstOrThrow({ where: { donationId: donation.id } });
    await expect(db.donationPublicationAudit.update({ where: { id: audit.id }, data: { action: "PUBLIC" } })).rejects.toThrow();
  });
});
