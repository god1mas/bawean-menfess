import { describe, expect, it, vi } from "vitest";
import { consentCodePattern, consentDigest, issueDonationConsent, reviewDonationPublication, moderateDonationVisibility } from "../../src/lib/donations/consent";
import { prepareSaweriaDonation } from "../../src/lib/donations/prepare";

const identityKey = Buffer.alloc(32, 11);
const consentKey = Buffer.alloc(32, 12);

describe("one-time donation consent", () => {
  it("audits hide and refuses unhide of a public donation without verified proof", async () => {
    const tx = {
      donation: { findUnique: vi.fn().mockResolvedValue({ id: "donation", source: "SAWERIA_WEBHOOK", visibility: "PUBLIC", isHidden: false, consentId: "consent", consent: null }), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      donationPublicationAudit: { create: vi.fn().mockResolvedValue({ id: "audit" }) },
    };
    const database = { $transaction: (fn: (value: typeof tx) => Promise<unknown>) => fn(tx) };
    expect(await moderateDonationVisibility(database as never, { saweriaId: "tx", action: "HIDE", actorUserId: "admin" })).toBe("UPDATED");
    expect(tx.donation.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { isHidden: true } }));
    expect(tx.donationPublicationAudit.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: "HIDE", actorUserId: "admin" }) }));
    tx.donation.findUnique.mockResolvedValueOnce({ id: "donation", source: "SAWERIA_WEBHOOK", visibility: "PUBLIC", isHidden: true, consentId: "consent", consent: null });
    expect(await moderateDonationVisibility(database as never, { saweriaId: "tx", action: "UNHIDE", actorUserId: "admin" })).toBe("NOT_ELIGIBLE");
  });

  it("issues a random expiring code while persisting only its digest and identity digest", async () => {
    const create = vi.fn().mockResolvedValue({ id: "consent-id" });
    const now = new Date("2026-12-21T00:00:00Z");
    const result = await issueDonationConsent({ donationConsent: { create } } as never, " DONOR@Example.com ", identityKey, consentKey, now);
    expect(consentCodePattern.test(result.code)).toBe(true);
    expect(result.expiresAt.toISOString()).toBe("2026-12-21T02:00:00.000Z");
    const saved = create.mock.calls[0]?.[0]?.data;
    if (!saved) throw new Error("Expected consent creation.");
    expect(Buffer.from(saved.proofDigest)).toEqual(consentDigest(result.code, consentKey));
    expect(JSON.stringify(saved)).not.toContain(result.code);
    expect(JSON.stringify(saved)).not.toContain("DONOR@Example.com");
  });

  it("requires an unused matching proof and atomically audits publication", async () => {
    const issue = vi.fn().mockResolvedValue({ id: "consent-id" });
    const issued = await issueDonationConsent({ donationConsent: { create: issue } } as never, "donor@example.com", identityKey, consentKey);
    const identityHash = issue.mock.calls[0]?.[0]?.data?.identityHash;
    if (!identityHash) throw new Error("Expected identity hash.");
    const tx = {
      donation: { findUnique: vi.fn().mockResolvedValue({ id: "donation-id", source: "SAWERIA_WEBHOOK", visibility: "PENDING", donatedAt: new Date(), donor: { identityHash } }), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      donationConsent: { findUnique: vi.fn().mockResolvedValue({ id: "consent-id", identityHash, allowPublication: true, createdAt: new Date(Date.now() - 60000), expiresAt: new Date(Date.now() + 60000), consumedAt: null }), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      donationPublicationAudit: { create: vi.fn().mockResolvedValue({ id: "audit-id" }) },
    };
    const database = { $transaction: (fn: (value: typeof tx) => Promise<unknown>) => fn(tx) };
    const result = await reviewDonationPublication(database as never, { saweriaId: "tx-id", code: issued.code, action: "PUBLIC", actorUserId: "admin-id" }, consentKey);
    expect(result).toBe("APPROVED");
    expect(tx.donationConsent.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ consumedAt: null, verifiedAt: null }) }));
    expect(tx.donation.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { visibility: "PUBLIC", consentId: "consent-id" } }));
    expect(tx.donationPublicationAudit.create).toHaveBeenCalledTimes(1);
    tx.donationConsent.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await reviewDonationPublication(database as never, { saweriaId: "tx-id", code: issued.code, action: "PUBLIC", actorUserId: "admin-id" }, consentKey)).toBe("NOT_ELIGIBLE");
  });

  it("strips consent codes from webhook text before private persistence", () => {
    const code = `BMCONSENT-${Buffer.alloc(32, 3).toString("base64url")}`;
    const prepared = prepareSaweriaDonation({ id: "ba8d4e82-efca-4b90-b28e-3d2e8688954d", version: "2026.12", amount_raw: 1000, donator_name: "Tester", donator_email: "donor@example.com", message: `Halo ${code}` }, identityKey);
    expect(prepared.visibility).toBe("PENDING");
    expect(prepared.message).not.toContain(code);
  });
});
