import { randomBytes, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";

function isolatedUrl(name: "POSTGRES_TEST_OWNER_URL" | "DATABASE_URL") {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required.`);

  const url = new URL(value);

  if (
    !["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname) ||
    url.pathname !== "/bawean_d1_test"
  ) {
    throw new Error("Disposable PostgreSQL database required.");
  }

  if (name === "DATABASE_URL" && url.username !== "bawean_app") {
    throw new Error("Restricted runtime role required.");
  }

  return value;
}

function client(url: string) {
  return new PrismaClient({
    adapter: new PrismaPg(
      { connectionString: url, max: 4, ssl: false },
      { schema: "app_private" },
    ),
  });
}

const ownerUrl = isolatedUrl("POSTGRES_TEST_OWNER_URL");
const runtimeUrl = isolatedUrl("DATABASE_URL");

const owner = client(ownerUrl);
const runtime = client(runtimeUrl);

const tables = [
  "donor",
  "donation",
  "donation_consent",
  "saweria_webhook_event",
];

afterAll(async () => {
  await Promise.all([owner.$disconnect(), runtime.$disconnect()]);
});

async function donorFixture() {
  return runtime.donor.create({
    data: {
      publicId: `BM-${randomUUID()}`,
      identityHash: randomBytes(32),
      identityKeyVersion: 1,
      displayName: "Synthetic Donor",
    },
  });
}

function donationData(donorId: string) {
  return {
    donorId,
    saweriaId: randomUUID(),
    amountRaw: 10000,
    displayName: "Synthetic Donor",
    source: "SAWERIA_WEBHOOK" as const,
    donatedAt: new Date(),
  };
}

async function donationFixture() {
  const donor = await donorFixture();
  const donation = await runtime.donation.create({
    data: donationData(donor.id),
  });
  return { donor, donation };
}

describe("Saweria donation database security", () => {
  it("DB19: keeps repeat visibility actions append-only and enforces consent on unhide", async () => {
    const { donor, donation } = await donationFixture();
    const now = new Date();
    const consent = await runtime.donationConsent.create({ data: {
      identityHash: donor.identityHash!, identityKeyVersion: 1, allowPublication: true,
      proofDigest: randomBytes(32), createdAt: now, verifiedAt: now, consumedAt: now,
      expiresAt: new Date(now.getTime() + 60000),
    } });
    await runtime.donation.update({ where: { id: donation.id }, data: { consentId: consent.id, visibility: "PUBLIC" } });
    await runtime.donation.update({ where: { id: donation.id }, data: { isHidden: true } });
    await runtime.donation.update({ where: { id: donation.id }, data: { isHidden: false } });
    await expect(runtime.$executeRaw`UPDATE app_private.donation_publication_audit SET action = 'HIDE'`).rejects.toThrow(/permission denied/i);
    const [index] = await owner.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*)::bigint AS count FROM pg_indexes WHERE schemaname = 'app_private'
      AND indexname = 'donation_publication_audit_donation_id_verified_at_idx'
    `;
    expect(index?.count).toBe(BigInt(1));
  });

  it("DB01: creates all four donation tables", async () => {
    const rows = await owner.$queryRaw<Array<{ table_name: string }>>`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'app_private'
    `;

    const names = rows.map((row) => row.table_name);

    for (const table of tables) {
      expect(names).toContain(table);
    }
  });

  it("DB02: enables RLS on all donation tables", async () => {
    const rows = await owner.$queryRaw<
      Array<{ name: string; enabled: boolean }>
    >`
      SELECT c.relname::text AS name, c.relrowsecurity AS enabled
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'app_private'
        AND c.relkind = 'r'
    `;

    for (const table of tables) {
      expect(rows.find((row) => row.name === table)?.enabled).toBe(true);
    }
  });

  async function expectRoleDenied(role: string) {
    for (const table of tables) {
      const qualified = `app_private.${table}`;

      for (const privilege of [
        "SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE",
      ]) {
        const [result] = await owner.$queryRaw<
          Array<{ allowed: boolean }>
        >`
          SELECT pg_catalog.has_table_privilege(
            ${role}, ${qualified}, ${privilege}
          ) AS allowed
        `;

        expect(result?.allowed).toBe(false);
      }

      const [columns] = await owner.$queryRaw<
        Array<{ allowed: boolean }>
      >`
        SELECT pg_catalog.has_any_column_privilege(
          ${role}, ${qualified}, 'SELECT, INSERT, UPDATE, REFERENCES'
        ) AS allowed
      `;

      expect(columns?.allowed).toBe(false);
    }
  }

  it("DB03: denies anon privileges", async () => {
    await expectRoleDenied("anon");
  });

  it("DB04: denies authenticated privileges", async () => {
    await expectRoleDenied("authenticated");
  });

  it("DB05: denies service_role privileges", async () => {
    await expectRoleDenied("service_role");
  });

  it("DB06: allows valid runtime donor creation", async () => {
    const donor = await donorFixture();

    expect(donor.identityHash?.length).toBe(32);
    expect(donor.isHidden).toBe(false);

    const stored = await runtime.donor.findUnique({
      where: { id: donor.id },
    });

    expect(stored?.publicId).toBe(donor.publicId);
  });

  it("DB07: rejects duplicate Saweria transaction IDs", async () => {
    const { donor, donation } = await donationFixture();

    await expect(
      runtime.donation.create({
        data: {
          ...donationData(donor.id),
          saweriaId: donation.saweriaId,
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("DB08: rejects zero and negative amounts", async () => {
    const donor = await donorFixture();

    for (const amountRaw of [0, -1000]) {
      await expect(
        runtime.donation.create({
          data: { ...donationData(donor.id), amountRaw },
        }),
      ).rejects.toThrow(/donation_positive_amount_check/i);
    }
  });

  it("DB09: rejects invalid identity digest lengths", async () => {
    for (const length of [0, 16, 31, 33]) {
      await expect(
        runtime.donor.create({
          data: {
            publicId: `BM-${randomUUID()}`,
            identityHash: randomBytes(length),
            identityKeyVersion: 1,
            displayName: "Invalid Digest",
          },
        }),
      ).rejects.toThrow(/donor_identity_check/i);
    }
  });

  it("DB10: rejects duplicate donor identity hashes", async () => {
    const donor = await donorFixture();

    await expect(
      runtime.donor.create({
        data: {
          publicId: `BM-${randomUUID()}`,
          identityHash: donor.identityHash,
          identityKeyVersion: 1,
          displayName: "Duplicate Identity",
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("DB11: prevents runtime amount and identity mutation", async () => {
    const { donor, donation } = await donationFixture();

    await expect(runtime.$executeRaw`
      UPDATE app_private.donation
      SET amount_raw = 999999
      WHERE id = ${donation.id}::uuid
    `).rejects.toThrow(/permission denied/i);

    await expect(runtime.$executeRaw`
      UPDATE app_private.donor
      SET identity_hash = ${randomBytes(32)}
      WHERE id = ${donor.id}::uuid
    `).rejects.toThrow(/permission denied/i);

    const stored = await owner.donation.findUniqueOrThrow({
      where: { id: donation.id },
    });

    expect(stored.amountRaw).toBe(10000);
  });

  it("DB12: prevents runtime transaction deletion", async () => {
    const { donation } = await donationFixture();

    await expect(runtime.$executeRaw`
      DELETE FROM app_private.donation
      WHERE id = ${donation.id}::uuid
    `).rejects.toThrow(/permission denied/i);

    await expect(runtime.$executeRaw`
      TRUNCATE app_private.donation
    `).rejects.toThrow(/permission denied/i);

    expect(
      await owner.donation.findUnique({
        where: { id: donation.id },
      }),
    ).not.toBeNull();
  });

  it("DB13: enforces legacy donation anonymity", async () => {
    const donor = await donorFixture();

    await expect(
      runtime.donation.create({
        data: {
          ...donationData(donor.id),
          source: "LEGACY_IMPORT",
          visibility: "LEGACY_ANONYMOUS",
          displayName: "Original Name",
        },
      }),
    ).rejects.toThrow(/donation_legacy_privacy_check/i);

    const legacy = await runtime.donation.create({
      data: {
        ...donationData(donor.id),
        source: "LEGACY_IMPORT",
        visibility: "LEGACY_ANONYMOUS",
        displayName: "Hamba Allah",
      },
    });

    expect(legacy.displayName).toBe("Hamba Allah");
  });

  it("DB14: rejects public donations without consent ID", async () => {
    const { donation } = await donationFixture();

    expect(donation.visibility).toBe("PENDING");

    await expect(
      runtime.donation.update({
        where: { id: donation.id },
        data: { visibility: "PUBLIC" },
      }),
    ).rejects.toThrow(/verified transaction consent required for public donation/i);
  });

  it("DB15: rejects invalid consent timestamps", async () => {
    const now = new Date();

    await expect(
      runtime.donationConsent.create({
        data: {
          identityHash: randomBytes(32),
          identityKeyVersion: 1,
          allowPublication: true,
          createdAt: now,
          expiresAt: new Date(now.getTime() - 1000),
        },
      }),
    ).rejects.toThrow(/donation_consent_integrity_check/i);
  });

  it("DB16: rejects simultaneous reuse of a consent ID", async () => {
    const donor = await donorFixture();
    const now = new Date();

    const consent = await runtime.donationConsent.create({
      data: {
        identityHash: donor.identityHash!,
        identityKeyVersion: 1,
        allowPublication: true,
        proofDigest: randomBytes(32),
        createdAt: now,
        verifiedAt: now,
        consumedAt: now,
        expiresAt: new Date(now.getTime() + 60000),
      },
    });

    const first = await runtime.donation.create({
      data: {
        ...donationData(donor.id),
        consentId: consent.id,
        visibility: "PUBLIC",
      },
    });

    expect(first.consentId).toBe(consent.id);

    await expect(
      runtime.donation.create({
        data: {
          ...donationData(donor.id),
          consentId: consent.id,
          visibility: "PUBLIC",
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("DB17: permits runtime moderation of visibility", async () => {
    const { donor, donation } = await donationFixture();

    const hidden = await runtime.donation.update({
      where: { id: donation.id },
      data: { isHidden: true },
    });

    const hiddenDonor = await runtime.donor.update({
      where: { id: donor.id },
      data: { isHidden: true },
    });

    expect(hidden.isHidden).toBe(true);
    expect(hiddenDonor.isHidden).toBe(true);
    expect(hidden.amountRaw).toBe(donation.amountRaw);
  });

  it("DB18: rejects invalid foreign keys", async () => {
    await expect(
      runtime.donation.create({
        data: donationData(randomUUID()),
      }),
    ).rejects.toMatchObject({ code: "P2003" });

    const donor = await donorFixture();

    await expect(
      runtime.donation.create({
        data: {
          ...donationData(donor.id),
          consentId: randomUUID(),
          visibility: "PUBLIC",
        },
      }),
    ).rejects.toThrow(/verified transaction consent required for public donation/i);
  });
});

describe("Donation publication policy V2", () => {
  async function publicV2Fixture() {
    const donor = await donorFixture();

    return runtime.donation.create({
      data: {
        ...donationData(donor.id),
        publicationPolicyVersion: 2,
        visibility: "PUBLIC",
      },
    });
  }

  it("DB20: permits automatic V2 publication without consent", async () => {
    const donation = await publicV2Fixture();

    expect(donation.visibility).toBe("PUBLIC");
    expect(donation.publicationPolicyVersion).toBe(2);
    expect(donation.consentId).toBeNull();

    const stored = await owner.donation.findUniqueOrThrow({
      where: { id: donation.id },
    });

    expect(stored.visibility).toBe("PUBLIC");
    expect(stored.amountRaw).toBe(10000);
  });

  it("DB21: rejects V1 publication without consent", async () => {
    const donor = await donorFixture();

    await expect(
      runtime.donation.create({
        data: {
          ...donationData(donor.id),
          publicationPolicyVersion: 1,
          visibility: "PUBLIC",
        },
      }),
    ).rejects.toThrow(/verified transaction consent required/i);
  });

  it("DB22: prevents changing V1 policy to V2", async () => {
    const { donation } = await donationFixture();

    expect(donation.publicationPolicyVersion).toBe(1);

    await expect(
      owner.donation.update({
        where: { id: donation.id },
        data: { publicationPolicyVersion: 2, visibility: "PUBLIC" },
      }),
    ).rejects.toThrow(/publication policy is immutable/i);

    await expect(
      runtime.donation.update({
        where: { id: donation.id },
        data: { publicationPolicyVersion: 2, visibility: "PUBLIC" },
      }),
    ).rejects.toThrow(/permission denied|publication policy is immutable/i);

    const stored = await owner.donation.findUniqueOrThrow({
      where: { id: donation.id },
    });

    expect(stored.publicationPolicyVersion).toBe(1);
    expect(stored.visibility).toBe("PENDING");
  });

  it("DB23: prevents changing V2 policy to V1", async () => {
    const donation = await publicV2Fixture();

    await expect(
      owner.donation.update({
        where: { id: donation.id },
        data: { publicationPolicyVersion: 1 },
      }),
    ).rejects.toThrow(/publication policy is immutable/i);

    await expect(
      runtime.donation.update({
        where: { id: donation.id },
        data: { publicationPolicyVersion: 1 },
      }),
    ).rejects.toThrow(/permission denied|publication policy is immutable/i);
  });

  it("DB24: rejects V2 for historical donations", async () => {
    const donor = await donorFixture();

    await expect(
      runtime.donation.create({
        data: {
          ...donationData(donor.id),
          source: "LEGACY_IMPORT",
          displayName: "Hamba Allah",
          visibility: "LEGACY_ANONYMOUS",
          publicationPolicyVersion: 2,
        },
      }),
    ).rejects.toThrow(/donation_publication_policy_check/i);
  });

  it("DB25: rejects unsupported publication policy versions", async () => {
    const donor = await donorFixture();

    for (const version of [-1, 0, 3, 99]) {
      await expect(
        runtime.donation.create({
          data: {
            ...donationData(donor.id),
            publicationPolicyVersion: version,
            visibility: "PRIVATE",
          },
        }),
      ).rejects.toThrow(/donation_publication_policy_check/i);
    }
  });

  it("DB26: permits hiding V2 donations", async () => {
    const donation = await publicV2Fixture();

    const hidden = await runtime.donation.update({
      where: { id: donation.id },
      data: { isHidden: true },
    });

    expect(hidden.isHidden).toBe(true);
    expect(hidden.visibility).toBe("PUBLIC");
    expect(hidden.publicationPolicyVersion).toBe(2);
    expect(hidden.amountRaw).toBe(donation.amountRaw);
  });

  it("DB27: permits unhiding V2 donations without consent", async () => {
    const donation = await publicV2Fixture();

    await runtime.donation.update({
      where: { id: donation.id },
      data: { isHidden: true },
    });

    const restored = await runtime.donation.update({
      where: { id: donation.id },
      data: { isHidden: false },
    });

    expect(restored.isHidden).toBe(false);
    expect(restored.visibility).toBe("PUBLIC");
    expect(restored.consentId).toBeNull();
    expect(restored.publicationPolicyVersion).toBe(2);
  });

  it("DB28: permits private V2 donations", async () => {
    const donor = await donorFixture();

    const donation = await runtime.donation.create({
      data: {
        ...donationData(donor.id),
        publicationPolicyVersion: 2,
        visibility: "PRIVATE",
      },
    });

    expect(donation.visibility).toBe("PRIVATE");
    expect(donation.consentId).toBeNull();
    expect(donation.publicationPolicyVersion).toBe(2);
  });

  it("DB29: rejects pending V2 donations", async () => {
    const donor = await donorFixture();

    await expect(
      runtime.donation.create({
        data: {
          ...donationData(donor.id),
          publicationPolicyVersion: 2,
          visibility: "PENDING",
        },
      }),
    ).rejects.toThrow(/donation_publication_policy_check/i);
  });
});
