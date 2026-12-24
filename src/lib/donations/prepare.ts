import "server-only";
import type { SaweriaPayload } from "./payload";
import { donorIdentityHash, redactDonorText } from "./identity";
import { DONOR_IDENTITY_KEY_VERSION, type DonationPublicationMode } from "./environment";

const consentCodePattern = /BMCONSENT-[A-Za-z0-9_-]{43}/gu;

export function hideConsentCodes(value: string) {
  return value.replace(consentCodePattern, "[kode persetujuan disembunyikan]");
}

export function prepareSaweriaDonation(
  payload: SaweriaPayload,
  identityKey: Buffer,
  receivedAt = new Date(),
  publicationMode: DonationPublicationMode = "V1_PENDING",
) {
  const identityHash = donorIdentityHash(payload.donator_email, identityKey);
  const displayName = Array.from(redactDonorText(hideConsentCodes(payload.donator_name), payload.donator_email).trim())
    .slice(0, 120).join("") || "Hamba Allah";
  const message = Array.from(redactDonorText(hideConsentCodes(payload.message), payload.donator_email))
    .slice(0, 4000).join("").trim() || null;

  return {
    saweriaId: payload.id.toLowerCase(),
    amountRaw: payload.amount_raw,
    displayName,
    identityHash,
    identityKeyVersion: identityHash ? DONOR_IDENTITY_KEY_VERSION : null,
    message,
    // created_at is not part of the provider's HMAC; use server receipt time.
    donatedAt: receivedAt,
    visibility: publicationMode === "V2_PUBLIC" ? "PUBLIC" as const :
      publicationMode === "V2_PRIVATE" ? "PRIVATE" as const : "PENDING" as const,
    publicationPolicyVersion: publicationMode === "V1_PENDING" ? 1 : 2,
    source: "SAWERIA_WEBHOOK" as const,
  };
}

export type PreparedSaweriaDonation = ReturnType<typeof prepareSaweriaDonation>;
