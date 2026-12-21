import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { importHistoricalDonations, parseHistoricalCsv } from "../../src/lib/donations/historical-import";

function testUrl(name: "DATABASE_URL" | "POSTGRES_TEST_OWNER_URL") {
  const value = process.env[name];
  if (!value) throw new Error("Disposable database required.");
  const url = new URL(value);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.pathname !== '/bawean_d1_test') throw new Error("Disposable database required.");
  return value;
}
const runtime = new PrismaClient({ adapter: new PrismaPg({ connectionString: testUrl("DATABASE_URL"), ssl: false }, { schema: "app_private" }) });
const owner = new PrismaClient({ adapter: new PrismaPg({ connectionString: testUrl("POSTGRES_TEST_OWNER_URL"), ssl: false }, { schema: "app_private" }) });
const key = Buffer.alloc(32, 71);
afterAll(async () => { await Promise.all([runtime.$disconnect(), owner.$disconnect()]); });

function csv(id: string, amount: number, email = "") {
  return `transaction_id,amount_raw,donated_at,email\n${id},${amount},2026-01-01T12:00:00+07:00,${email}\n`;
}

describe("disposable historical import", () => {
  it("stores only HMAC identity, creates a separate public legacy ID, and is idempotent", async () => {
    const id = randomUUID();
    const raw = csv(id, 25000, "legacy@example.invalid");
    expect(await importHistoricalDonations(runtime, parseHistoricalCsv(raw), key)).toEqual({ created: 1, duplicates: 0, total: 1 });
    expect(await importHistoricalDonations(runtime, parseHistoricalCsv(raw), key)).toEqual({ created: 0, duplicates: 1, total: 1 });
    const donation = await owner.donation.findUniqueOrThrow({ where: { saweriaId: id }, include: { donor: true } });
    expect(donation.displayName).toBe("Hamba Allah");
    expect(donation.visibility).toBe("LEGACY_ANONYMOUS");
    expect(donation.donor.legacyPublicId).not.toBe(donation.donor.publicId);
    expect(donation.donor.identityHash?.length).toBe(32);
    expect(JSON.stringify(donation)).not.toContain("legacy@example.invalid");
  });

  it("rolls back every row when a later transaction conflicts", async () => {
    const existingId = randomUUID();
    await importHistoricalDonations(runtime, parseHistoricalCsv(csv(existingId, 1000)), key);
    const newId = randomUUID();
    const raw = `transaction_id,amount_raw,donated_at,email\n${newId},1000,2026-01-01T12:00:00+07:00,\n${existingId},2000,2026-01-01T12:00:00+07:00,\n`;
    await expect(importHistoricalDonations(runtime, parseHistoricalCsv(raw), key)).rejects.toMatchObject({ code: "CONFLICT", row: 3 });
    expect(await owner.donation.findUnique({ where: { saweriaId: newId } })).toBeNull();
  });

  it("detects cross-source duplicate IDs without rewriting the webhook donation", async () => {
    const donor = await runtime.donor.create({ data: { publicId: `BM-${randomUUID()}`, displayName: "Synthetic" } });
    const id = randomUUID();
    await runtime.donation.create({ data: { donorId: donor.id, saweriaId: id, amountRaw: 3000, displayName: "Synthetic", source: "SAWERIA_WEBHOOK", donatedAt: new Date() } });
    expect(await importHistoricalDonations(runtime, parseHistoricalCsv(csv(id, 3000)), key)).toEqual({ created: 0, duplicates: 1, total: 1 });
    expect(await owner.donation.count({ where: { saweriaId: id } })).toBe(1);
  });
});
