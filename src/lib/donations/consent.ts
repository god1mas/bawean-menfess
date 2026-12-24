import "server-only";

import { createHmac, randomBytes } from "node:crypto";
import type { PrismaClient } from "@/generated/prisma/client";
import { donorIdentityHash } from "./identity";
import { DONOR_IDENTITY_KEY_VERSION } from "./environment";

export const CONSENT_LIFETIME_MS = 2 * 60 * 60 * 1000;
export const consentCodePattern = /^BMCONSENT-[A-Za-z0-9_-]{43}$/u;

export function consentDigest(code: string, key: Buffer) {
  return createHmac("sha256", key)
    .update("bawean-menfess:donation-consent:v1\0", "utf8")
    .update(code, "utf8").digest();
}

export async function issueDonationConsent(
  database: Pick<PrismaClient, "donationConsent">,
  email: string,
  identityKey: Buffer,
  consentKey: Buffer,
  now = new Date(),
) {
  const identityHash = donorIdentityHash(email, identityKey);
  if (!identityHash) throw new Error("Consent email required.");
  const code = `BMCONSENT-${randomBytes(32).toString("base64url")}`;
  const expiresAt = new Date(now.getTime() + CONSENT_LIFETIME_MS);
  await database.donationConsent.create({
    data: {
      identityHash: Uint8Array.from(identityHash),
      identityKeyVersion: DONOR_IDENTITY_KEY_VERSION,
      allowPublication: true,
      proofDigest: Uint8Array.from(consentDigest(code, consentKey)),
      expiresAt,
    },
    select: { id: true },
  });
  return { code, expiresAt };
}

export async function reviewDonationPublication(
  database: Pick<PrismaClient, "$transaction">,
  input: { saweriaId: string; code?: string; action: "PUBLIC" | "PRIVATE"; actorUserId: string },
  consentKey: Buffer,
  now = new Date(),
): Promise<"APPROVED" | "PRIVATE" | "NOT_ELIGIBLE"> {
  if (input.action === "PUBLIC" && (!input.code || !consentCodePattern.test(input.code))) return "NOT_ELIGIBLE";
  if (input.action === "PRIVATE" && input.code) return "NOT_ELIGIBLE";
  return database.$transaction(async (tx) => {
    const donation = await tx.donation.findUnique({
      where: { saweriaId: input.saweriaId.toLowerCase() },
      select: { id: true, source: true, visibility: true, donatedAt: true, donor: { select: { identityHash: true } } },
    });
    if (!donation || donation.source !== "SAWERIA_WEBHOOK" || donation.visibility !== "PENDING") return "NOT_ELIGIBLE";

    let consentId: string | null = null;
    if (input.action === "PUBLIC") {
      if (!donation.donor.identityHash) return "NOT_ELIGIBLE";
      const digest = consentDigest(input.code!, consentKey);
      const proof = await tx.donationConsent.findUnique({
        where: { proofDigest: Uint8Array.from(digest) },
        select: { id: true, identityHash: true, allowPublication: true, createdAt: true, expiresAt: true, consumedAt: true },
      });
      if (!proof || !proof.allowPublication || proof.consumedAt || proof.expiresAt <= now ||
        proof.createdAt > donation.donatedAt || proof.expiresAt < donation.donatedAt ||
        !Buffer.from(proof.identityHash).equals(Buffer.from(donation.donor.identityHash))) return "NOT_ELIGIBLE";
      const consumed = await tx.donationConsent.updateMany({
        where: { id: proof.id, consumedAt: null, verifiedAt: null, expiresAt: { gt: now } },
        data: { verifiedAt: now, consumedAt: now },
      });
      if (consumed.count !== 1) return "NOT_ELIGIBLE";
      consentId = proof.id;
    }

    const updated = await tx.donation.updateMany({
      where: { id: donation.id, visibility: "PENDING", consentId: null },
      data: { visibility: input.action, ...(consentId ? { consentId } : {}) },
    });
    if (updated.count !== 1) throw new Error("Donation changed during review.");
    await tx.donationPublicationAudit.create({
      data: { donationId: donation.id, consentId, actorUserId: input.actorUserId, action: input.action, verifiedAt: now },
      select: { id: true },
    });
    return input.action === "PUBLIC" ? "APPROVED" : "PRIVATE";
  }, { maxWait: 5000, timeout: 10000 });
}

export async function moderateDonationVisibility(
  database: Pick<PrismaClient, "$transaction">,
  input: { saweriaId: string; action: "REJECT" | "HIDE" | "UNHIDE"; actorUserId: string },
  now = new Date(),
): Promise<"UPDATED" | "NOT_ELIGIBLE"> {
  return database.$transaction(async (tx) => {
    const donation = await tx.donation.findUnique({
      where: { saweriaId: input.saweriaId.toLowerCase() },
      select: {
        id: true, source: true, visibility: true, isHidden: true, consentId: true, publicationPolicyVersion: true,
        consent: { select: { allowPublication: true, proofDigest: true, verifiedAt: true, consumedAt: true, expiresAt: true } },
      },
    });
    if (!donation) return "NOT_ELIGIBLE";
    if (input.action === "REJECT" && (donation.source !== "SAWERIA_WEBHOOK" || donation.visibility !== "PENDING")) return "NOT_ELIGIBLE";
    if (input.action === "HIDE" && (donation.isHidden || !["PUBLIC", "LEGACY_ANONYMOUS"].includes(donation.visibility))) return "NOT_ELIGIBLE";
    if (input.action === "UNHIDE") {
      if (!donation.isHidden || !["PUBLIC", "LEGACY_ANONYMOUS"].includes(donation.visibility)) return "NOT_ELIGIBLE";
      if (donation.visibility === "PUBLIC" && donation.publicationPolicyVersion !== 2 && (!donation.consentId || !donation.consent?.allowPublication || !donation.consent.proofDigest ||
        !donation.consent.verifiedAt || !donation.consent.consumedAt || donation.consent.expiresAt <= donation.consent.consumedAt)) return "NOT_ELIGIBLE";
    }
    const updated = await tx.donation.updateMany({
      where: { id: donation.id, visibility: donation.visibility, isHidden: donation.isHidden },
      data: input.action === "REJECT" ? { visibility: "PRIVATE" } : { isHidden: input.action === "HIDE" },
    });
    if (updated.count !== 1) throw new Error("Donation changed during visibility review.");
    await tx.donationPublicationAudit.create({
      data: { donationId: donation.id, consentId: donation.consentId, actorUserId: input.actorUserId, action: input.action, verifiedAt: now },
      select: { id: true },
    });
    return "UPDATED";
  }, { maxWait: 5000, timeout: 10000 });
}
