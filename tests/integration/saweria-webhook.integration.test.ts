import { createHmac, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { createSaweriaWebhookHandler } from "@/lib/donations/webhook-handler";
import { persistSaweriaDonation } from "@/lib/donations/repository";

const url = new URL(process.env.DATABASE_URL ?? "");
if (url.hostname !== "127.0.0.1" || url.pathname !== "/bawean_d1_test" || url.username !== "bawean_app") {
  throw new Error("Disposable restricted database required.");
}
const db = new PrismaClient({ adapter: new PrismaPg({
  connectionString: url.toString(), max: 4, ssl: false,
}, { schema: "app_private" }) });
afterAll(() => db.$disconnect());

const env = {
  SAWERIA_WEBHOOK_ENABLED: "true", SAWERIA_STREAMING_KEY: "integration-only-stream-key",
  DONOR_IDENTITY_SECRET: "x".repeat(32), DONOR_CONSENT_SECRET: "y".repeat(32),
};
const handle = createSaweriaWebhookHandler((input) => persistSaweriaDonation(db, input), env);

describe("signed Saweria callback integration", () => {
  it("rejects forged callbacks and processes an authentic test callback exactly once", async () => {
    const id = randomUUID(), email = `${randomUUID()}@example.test`;
    const body = {
      version: "2022.01", id, amount_raw: 25000, donator_name: "Hamba Allah",
      donator_email: email, message: `Thanks from ${email}`,
    };
    const signature = createHmac("sha256", env.SAWERIA_STREAMING_KEY)
      .update([body.version, id, body.amount_raw, body.donator_name, email].join(""))
      .digest("hex");
    const call = (sig: string) => handle(new Request("https://example.test/api/webhooks/saweria", {
      method: "POST", headers: { "Content-Type": "application/json", "Saweria-Callback-Signature": sig },
      body: JSON.stringify(body),
    }));
    expect((await call("0".repeat(64))).status).toBe(401);
    expect(await db.donation.count({ where: { saweriaId: id } })).toBe(0);
    expect((await call(signature)).status).toBe(200);
    expect((await call(signature)).status).toBe(200);
    const records = await db.donation.findMany({
      where: { saweriaId: id }, include: { donor: true },
    });
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ visibility: "PENDING", consentId: null, amountRaw: 25000 });
    expect(JSON.stringify(records)).not.toContain(email);
    expect(await db.saweriaWebhookEvent.count({ where: { saweriaId: id } })).toBe(1);
  });
});
