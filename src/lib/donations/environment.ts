import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";

export type DonationEnvironment = Partial<NodeJS.ProcessEnv> & {
  SAWERIA_WEBHOOK_ENABLED?: string;
  DONATION_PUBLICATION_V2_ENABLED?: string;
  DONATION_AUTOPUBLISH_V2_ENABLED?: string;
  DONATION_PUBLIC_NOTICE_CONFIRMED?: string;
  SAWERIA_STREAMING_KEY?: string;
  DONOR_IDENTITY_SECRET?: string;
  DONOR_CONSENT_SECRET?: string;
  BETTER_AUTH_SECRET?: string;
  TRACKING_CODE_HMAC_KEY_V1?: string;
  TRACKING_URL_HMAC_KEY_V1?: string;
  RATE_LIMIT_IDENTIFIER_HMAC_KEY_V1?: string;
  CRON_SECRET?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
};

export const DONOR_IDENTITY_KEY_VERSION = 1;

export type DonationPublicationMode = "V1_PENDING" | "V2_PRIVATE" | "V2_PUBLIC";

// Webhook signatures do not prove a donor saw any publication notice.
// Public rollout requires an independently reviewed operator activation gate.
export function donationPublicationMode(environment: DonationEnvironment = process.env): DonationPublicationMode {
  if (environment.DONATION_PUBLICATION_V2_ENABLED !== "true") return "V1_PENDING";
  if (environment.DONATION_AUTOPUBLISH_V2_ENABLED !== "true" ||
      environment.DONATION_PUBLIC_NOTICE_CONFIRMED !== "true") return "V2_PRIVATE";
  return "V2_PUBLIC";
}

export function saweriaWebhookEnabled(
  environment: DonationEnvironment = process.env,
): boolean {
  return environment.SAWERIA_WEBHOOK_ENABLED === "true";
}

function requiredSecret(
  value: string | undefined,
  name: string,
  minimumBytes: number,
): Buffer {
  if (
    !value ||
    value.trim() !== value ||
    Buffer.byteLength(value, "utf8") < minimumBytes
  ) {
    throw new Error(`${name} is missing or invalid.`);
  }

  return Buffer.from(value, "utf8");
}

function fingerprint(value: Buffer) {
  return createHash("sha256").update(value).digest();
}

export function loadDonationSecrets(
  environment: DonationEnvironment = process.env,
) {
  const streamingKey = requiredSecret(
    environment.SAWERIA_STREAMING_KEY,
    "SAWERIA_STREAMING_KEY",
    1,
  );

  const identityKey = requiredSecret(
    environment.DONOR_IDENTITY_SECRET,
    "DONOR_IDENTITY_SECRET",
    32,
  );

  const consentKey = requiredSecret(
    environment.DONOR_CONSENT_SECRET,
    "DONOR_CONSENT_SECRET",
    32,
  );

  const donationSecrets: Array<[string, Buffer]> = [
    ["SAWERIA_STREAMING_KEY", streamingKey],
    ["DONOR_IDENTITY_SECRET", identityKey],
    ["DONOR_CONSENT_SECRET", consentKey],
  ];

  const existingNames = [
    "BETTER_AUTH_SECRET",
    "TRACKING_CODE_HMAC_KEY_V1",
    "TRACKING_URL_HMAC_KEY_V1",
    "RATE_LIMIT_IDENTIFIER_HMAC_KEY_V1",
    "CRON_SECRET",
    "SUPABASE_SERVICE_ROLE_KEY",
  ] as const;

  const allSecrets = [...donationSecrets];

  for (const name of existingNames) {
    const value = environment[name];

    if (value) {
      allSecrets.push([name, Buffer.from(value, "utf8")]);
    }
  }

  for (const [name, value] of donationSecrets) {
    for (const [otherName, otherValue] of allSecrets) {
      if (name === otherName) continue;

      if (
        timingSafeEqual(
          fingerprint(value),
          fingerprint(otherValue),
        )
      ) {
        throw new Error(`${name} and ${otherName} must be independent.`);
      }
    }
  }

  return {
    streamingKey,
    identityKey,
    consentKey,
    identityKeyVersion: DONOR_IDENTITY_KEY_VERSION,
  };
}
