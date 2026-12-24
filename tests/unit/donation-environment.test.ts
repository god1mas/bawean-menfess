import { describe, expect, it } from "vitest";
import {
  DONOR_IDENTITY_KEY_VERSION,
  loadDonationSecrets,
  saweriaWebhookEnabled,
  donationPublicationMode,
} from "../../src/lib/donations/environment";

const environment = {
  SAWERIA_WEBHOOK_ENABLED: "true",
  SAWERIA_STREAMING_KEY: "synthetic-saweria-streaming-key",
  DONOR_IDENTITY_SECRET: "i".repeat(32),
  DONOR_CONSENT_SECRET: "c".repeat(32),
  BETTER_AUTH_SECRET: "a".repeat(32),
  TRACKING_CODE_HMAC_KEY_V1: "t".repeat(32),
  TRACKING_URL_HMAC_KEY_V1: "u".repeat(32),
  RATE_LIMIT_IDENTIFIER_HMAC_KEY_V1: "r".repeat(32),
  CRON_SECRET: "x".repeat(32),
  SUPABASE_SERVICE_ROLE_KEY: "synthetic-service-role-key",
};

describe("donation environment security", () => {
  it("disables webhook by default", () => {
    expect(saweriaWebhookEnabled({})).toBe(false);
  });

  it("requires an exact opt-in value", () => {
    for (const value of ["false", "TRUE", "1", "yes", " true "]) {
      expect(
        saweriaWebhookEnabled({
          SAWERIA_WEBHOOK_ENABLED: value,
        }),
      ).toBe(false);
    }

    expect(saweriaWebhookEnabled(environment)).toBe(true);
  });

  it("loads independent server secrets", () => {
    const result = loadDonationSecrets(environment);

    expect(result.streamingKey.toString("utf8"))
      .toBe(environment.SAWERIA_STREAMING_KEY);

    expect(result.identityKey).toHaveLength(32);
    expect(result.consentKey).toHaveLength(32);
    expect(result.identityKeyVersion)
      .toBe(DONOR_IDENTITY_KEY_VERSION);
  });

  it("rejects a missing streaming key", () => {
    expect(() =>
      loadDonationSecrets({
        ...environment,
        SAWERIA_STREAMING_KEY: undefined,
      }),
    ).toThrow(/SAWERIA_STREAMING_KEY/);
  });

  it("preserves provider-issued streaming key bytes", () => {
    const result = loadDonationSecrets({
      ...environment,
      SAWERIA_STREAMING_KEY: "provider-key",
    });

    expect(result.streamingKey.toString("utf8"))
      .toBe("provider-key");
  });

  it("rejects missing internal secrets", () => {
    for (const name of [
      "DONOR_IDENTITY_SECRET",
      "DONOR_CONSENT_SECRET",
    ] as const) {
      expect(() =>
        loadDonationSecrets({
          ...environment,
          [name]: undefined,
        }),
      ).toThrow(name);
    }
  });

  it("rejects short internal secrets", () => {
    for (const name of [
      "DONOR_IDENTITY_SECRET",
      "DONOR_CONSENT_SECRET",
    ] as const) {
      expect(() =>
        loadDonationSecrets({
          ...environment,
          [name]: "short",
        }),
      ).toThrow(name);
    }
  });

  it("rejects whitespace around secrets", () => {
    expect(() =>
      loadDonationSecrets({
        ...environment,
        SAWERIA_STREAMING_KEY: " key ",
      }),
    ).toThrow(/SAWERIA_STREAMING_KEY/);
  });

  it("rejects reused donation secrets", () => {
    expect(() =>
      loadDonationSecrets({
        ...environment,
        DONOR_CONSENT_SECRET: environment.DONOR_IDENTITY_SECRET,
      }),
    ).toThrow(/independent/);

    expect(() =>
      loadDonationSecrets({
        ...environment,
        SAWERIA_STREAMING_KEY: environment.DONOR_IDENTITY_SECRET,
      }),
    ).toThrow(/independent/);
  });

  it("rejects reuse of existing application secrets", () => {
    for (const name of [
      "BETTER_AUTH_SECRET",
      "TRACKING_CODE_HMAC_KEY_V1",
      "TRACKING_URL_HMAC_KEY_V1",
      "RATE_LIMIT_IDENTIFIER_HMAC_KEY_V1",
      "CRON_SECRET",
      "SUPABASE_SERVICE_ROLE_KEY",
    ] as const) {
      expect(() =>
        loadDonationSecrets({
          ...environment,
          [name]: environment.DONOR_IDENTITY_SECRET,
        }),
      ).toThrow(/independent/);
    }
  });

  it("does not expose secret values in validation errors", () => {
    expect(() =>
      loadDonationSecrets({
        ...environment,
        DONOR_CONSENT_SECRET: "sensitive-short-value",
      }),
    ).toThrow(/^DONOR_CONSENT_SECRET is missing or invalid\.$/);
  });

  it("does not require secrets merely to check a disabled feature", () => {
    expect(() => saweriaWebhookEnabled({})).not.toThrow();
  });
});

describe("V2 publication gates", () => {
  it("defaults to legacy pending, even when public flags alone are present", () => {
    expect(donationPublicationMode({})).toBe("V1_PENDING");
    expect(donationPublicationMode({ DONATION_AUTOPUBLISH_V2_ENABLED: "true", DONATION_PUBLIC_NOTICE_CONFIRMED: "true" })).toBe("V1_PENDING");
  });
  it("keeps V2 private until both independent public gates are explicit", () => {
    const enabled = { DONATION_PUBLICATION_V2_ENABLED: "true" };
    expect(donationPublicationMode(enabled)).toBe("V2_PRIVATE");
    expect(donationPublicationMode({ ...enabled, DONATION_AUTOPUBLISH_V2_ENABLED: "true" })).toBe("V2_PRIVATE");
    expect(donationPublicationMode({ ...enabled, DONATION_PUBLIC_NOTICE_CONFIRMED: "true" })).toBe("V2_PRIVATE");
    expect(donationPublicationMode({ ...enabled, DONATION_AUTOPUBLISH_V2_ENABLED: "true", DONATION_PUBLIC_NOTICE_CONFIRMED: "true" })).toBe("V2_PUBLIC");
  });
});
