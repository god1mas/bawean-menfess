import { randomBytes, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";

function client(name: "DATABASE_URL" | "POSTGRES_TEST_OWNER_URL") {
  const value = process.env[name];
  if (!value) throw new Error("Disposable database required.");
  const url = new URL(value);
  if (url.hostname !== "127.0.0.1" || url.pathname !== "/bawean_d1_test") throw new Error("Disposable database required.");
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: value, ssl: false }, { schema: "app_private" }) });
}
const runtime = client("DATABASE_URL");
const owner = client("POSTGRES_TEST_OWNER_URL");
afterAll(() => Promise.all([runtime.$disconnect(), owner.$disconnect()]));

describe("expired consent retention", () => {
  it("deletes only expired unused consent, preserving consumed and linked evidence", async () => {
    const past = new Date("2025-01-01T00:00:00Z");
    const expired = new Date("2025-01-01T01:00:00Z");
    const unused = await runtime.donationConsent.create({ data: { identityHash: randomBytes(32), identityKeyVersion: 1, allowPublication: true, proofDigest: randomBytes(32), createdAt: past, expiresAt: expired } });
    const consumed = await runtime.donationConsent.create({ data: { identityHash: randomBytes(32), identityKeyVersion: 1, allowPublication: true, proofDigest: randomBytes(32), createdAt: past, expiresAt: expired, verifiedAt: past, consumedAt: past } });
    const linked = await runtime.donationConsent.create({ data: { identityHash: randomBytes(32), identityKeyVersion: 1, allowPublication: false, createdAt: past, expiresAt: expired } });
    const donor = await runtime.donor.create({ data: { publicId: `BM-${randomUUID()}`, displayName: "Synthetic" } });
    await runtime.donation.create({ data: { donorId: donor.id, saweriaId: randomUUID(), amountRaw: 1, displayName: "Synthetic", source: "SAWERIA_WEBHOOK", visibility: "PRIVATE", donatedAt: past, consentId: linked.id } });
    const rows = await runtime.$queryRaw<Array<{ removed: number }>>`SELECT app_private.prune_expired_donation_consent(100) AS removed`;
    expect(rows[0]?.removed).toBeGreaterThanOrEqual(1);
    expect(await owner.donationConsent.findUnique({ where: { id: unused.id } })).toBeNull();
    expect(await owner.donationConsent.findUnique({ where: { id: consumed.id } })).not.toBeNull();
    expect(await owner.donationConsent.findUnique({ where: { id: linked.id } })).not.toBeNull();
    await expect(runtime.$executeRaw`DELETE FROM app_private.donation_consent WHERE id = ${consumed.id}::uuid`).rejects.toThrow(/permission denied/i);
  });

  it("limits invocation and denies public roles", async () => {
    await expect(runtime.$queryRaw`SELECT app_private.prune_expired_donation_consent(101)`).rejects.toThrow(/invalid cleanup limit/i);
    const grants = await owner.$queryRaw<Array<{ service_allowed: boolean; anon_allowed: boolean; runtime_allowed: boolean }>>`
      SELECT has_function_privilege('anon', 'app_private.prune_expired_donation_consent(integer)', 'EXECUTE') AS anon_allowed,
        has_function_privilege('service_role', 'app_private.prune_expired_donation_consent(integer)', 'EXECUTE') AS service_allowed,
        has_function_privilege('bawean_app', 'app_private.prune_expired_donation_consent(integer)', 'EXECUTE') AS runtime_allowed
    `;
    expect(grants[0]).toEqual({ anon_allowed: false, service_allowed: false, runtime_allowed: true });
    const owners = await owner.$queryRaw<Array<{ owner_name: string }>>`
      SELECT pg_get_userbyid(p.proowner)::text AS owner_name FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'app_private' AND p.proname = 'prune_expired_donation_consent'
    `;
    expect(owners).toEqual([{ owner_name: "postgres" }]);
  });
});
