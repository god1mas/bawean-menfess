import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { saweriaPayloadSchema } from "@/lib/donations/payload";
import { prepareSaweriaDonation } from "@/lib/donations/prepare";
import { persistSaweriaDonation } from "@/lib/donations/repository";

const url = new URL(process.env.DATABASE_URL ?? "");
if (url.hostname !== "127.0.0.1" || url.pathname !== "/bawean_d1_test" || url.username !== "bawean_app") {
  throw new Error("Disposable restricted database required.");
}
const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: url.toString(), max: 4, ssl: false }, { schema: "app_private" }),
});
afterAll(() => db.$disconnect());
const key = Buffer.from("i".repeat(32));
function donation(email = `${randomUUID()}@example.test`) {
  return prepareSaweriaDonation(saweriaPayloadSchema.parse({
    version: "2022.01", id: randomUUID(), amount_raw: 10000,
    donator_name: "Synthetic", donator_email: email, message: "Test local",
  }), key);
}

describe("Saweria ingestion on disposable PostgreSQL", () => {
  it("stores one pending record and one event, without creating duplicates", async () => {
    const input = donation();
    expect(await persistSaweriaDonation(db, input)).toBe("CREATED");
    expect(await persistSaweriaDonation(db, { ...input, message: "changed unsigned message" })).toBe("DUPLICATE");
    expect(await persistSaweriaDonation(db, { ...input, amountRaw: 9999 })).toBe("CONFLICT");
    const row = await db.donation.findUniqueOrThrow({ where: { saweriaId: input.saweriaId } });
    expect(row).toMatchObject({ visibility: "PENDING", consentId: null, amountRaw: 10000, message: "Test local" });
    expect(await db.saweriaWebhookEvent.count({ where: { saweriaId: input.saweriaId } })).toBe(1);
  });
  it("groups the same email but separates different emails with the same name", async () => {
    const email = `${randomUUID()}@example.test`;
    const a = donation(email), b = donation(email.toUpperCase()), c = donation();
    await persistSaweriaDonation(db, a);
    await persistSaweriaDonation(db, b);
    await persistSaweriaDonation(db, c);
    const ids = await Promise.all([a,b,c].map((input) => db.donation.findUniqueOrThrow({
      where: { saweriaId: input.saweriaId }, select: { donorId: true },
    })));
    expect(ids[0]!.donorId).toBe(ids[1]!.donorId);
    expect(ids[0]!.donorId).not.toBe(ids[2]!.donorId);
  });
  it("handles concurrent retry without creating duplicate records", async () => {
    const input = donation();
    const results = await Promise.all([persistSaweriaDonation(db, input), persistSaweriaDonation(db, input)]);
    expect(results.sort()).toEqual(["CREATED", "DUPLICATE"]);
    expect(await db.donation.count({ where: { saweriaId: input.saweriaId } })).toBe(1);
    expect(await db.saweriaWebhookEvent.count({ where: { saweriaId: input.saweriaId } })).toBe(1);
  });
  it("does not merge donors with no email into a shared identity", async () => {
    const a = donation(""), b = donation("");
    await persistSaweriaDonation(db, a);
    await persistSaweriaDonation(db, b);
    const first = await db.donation.findUniqueOrThrow({ where: { saweriaId: a.saweriaId } });
    const second = await db.donation.findUniqueOrThrow({ where: { saweriaId: b.saweriaId } });
    expect(first.donorId).not.toBe(second.donorId);
  });
});

describe("versioned Saweria publication on disposable PostgreSQL", () => {
  it("persists private V2 once and never promotes a duplicate after rollout changes", async () => {
    const input = { ...donation(), visibility: "PRIVATE" as const, publicationPolicyVersion: 2 };
    expect(await persistSaweriaDonation(db, input)).toBe("CREATED");
    expect(await persistSaweriaDonation(db, { ...input, visibility: "PUBLIC" })).toBe("DUPLICATE");
    const row = await db.donation.findUniqueOrThrow({ where: { saweriaId: input.saweriaId } });
    expect(row).toMatchObject({ visibility: "PRIVATE", publicationPolicyVersion: 2, consentId: null });
    expect(await db.saweriaWebhookEvent.count({ where: { saweriaId: input.saweriaId } })).toBe(1);
  });
  it("persists eligible public V2 without legacy consent", async () => {
    const input = { ...donation(), visibility: "PUBLIC" as const, publicationPolicyVersion: 2 };
    expect(await persistSaweriaDonation(db, input)).toBe("CREATED");
    const row = await db.donation.findUniqueOrThrow({ where: { saweriaId: input.saweriaId } });
    expect(row).toMatchObject({ visibility: "PUBLIC", publicationPolicyVersion: 2, consentId: null });
  });
});
