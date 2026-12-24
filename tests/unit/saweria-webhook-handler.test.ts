import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createSaweriaWebhookHandler } from "@/lib/donations/webhook-handler";
import type { PreparedSaweriaDonation } from "@/lib/donations/prepare";
import type { DonationIngestResult } from "@/lib/donations/repository";

const environment = {
  SAWERIA_WEBHOOK_ENABLED: "true", SAWERIA_STREAMING_KEY: "synthetic-stream",
  DONOR_IDENTITY_SECRET: "i".repeat(32), DONOR_CONSENT_SECRET: "c".repeat(32),
};
const body = {
  version: "2022.01", id: "12345678-1234-1234-1234-123456789abc",
  amount_raw: 10000, donator_name: "Nder", donator_email: "private@example.test",
  message: "Semangat!",
};
const signature = createHmac("sha256", environment.SAWERIA_STREAMING_KEY)
  .update([body.version, body.id, body.amount_raw, body.donator_name, body.donator_email].join(""))
  .digest("hex");
function request(text = JSON.stringify(body), sig = signature, contentType = "application/json") {
  return new Request("https://example.test/api/webhooks/saweria", {
    method: "POST", body: text, headers: {
      "Content-Type": contentType, "Saweria-Callback-Signature": sig,
    },
  });
}
function fakePersist(result: DonationIngestResult = "CREATED") {
  return vi.fn(async (_input: PreparedSaweriaDonation): Promise<DonationIngestResult> => {
    void _input;
    return result;
  });
}
describe("Saweria webhook handler", () => {
  it("does not parse or persist while disabled", async () => {
    const persist = fakePersist();
    expect((await createSaweriaWebhookHandler(persist, {})(request())).status).toBe(404);
    expect(persist).not.toHaveBeenCalled();
  });
  it("accepts valid signatures, returns no private data, and remains pending", async () => {
    const persist = fakePersist();
    const response = await createSaweriaWebhookHandler(persist, environment)(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(persist.mock.calls[0]?.[0].visibility).toBe("PENDING");
    expect(JSON.stringify(persist.mock.calls)).not.toContain("private@example.test");
  });
  it("rejects invalid signature and malformed JSON without persistence", async () => {
    const persist = fakePersist();
    const handler = createSaweriaWebhookHandler(persist, environment);
    expect((await handler(request(JSON.stringify(body), "0".repeat(64)))).status).toBe(401);
    expect((await handler(request("{"))).status).toBe(400);
    expect((await handler(request(JSON.stringify(body), signature, "text/plain"))).status).toBe(415);
    expect((await handler(request("x".repeat(32769)))).status).toBe(413);
    expect(persist).not.toHaveBeenCalled();
  });
  it("acknowledges retry, rejects conflict, and fails closed for missing secrets", async () => {
    expect((await createSaweriaWebhookHandler(fakePersist("DUPLICATE"), environment)(request())).status).toBe(200);
    expect((await createSaweriaWebhookHandler(fakePersist("CONFLICT"), environment)(request())).status).toBe(409);
    const persist = fakePersist();
    expect((await createSaweriaWebhookHandler(persist, { ...environment, DONOR_IDENTITY_SECRET: undefined })(request())).status).toBe(503);
    expect(persist).not.toHaveBeenCalled();
  });
  it("does not disclose internal database errors", async () => {
    const persist = fakePersist();
    persist.mockRejectedValueOnce(new Error("PRIVATE_DATABASE_DETAIL"));
    const response = await createSaweriaWebhookHandler(persist, environment)(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ok: false });
  });
  it("keeps V2 private without the complete public activation gate", async () => {
    const persist = fakePersist();
    const flags = { ...environment, DONATION_PUBLICATION_V2_ENABLED: "true" };
    expect((await createSaweriaWebhookHandler(persist, flags)(request())).status).toBe(200);
    expect(persist.mock.calls[0]?.[0]).toMatchObject({ visibility: "PRIVATE", publicationPolicyVersion: 2 });
  });
  it("prepares public V2 only with all explicit activation flags", async () => {
    const persist = fakePersist();
    const flags = { ...environment, DONATION_PUBLICATION_V2_ENABLED: "true", DONATION_AUTOPUBLISH_V2_ENABLED: "true", DONATION_PUBLIC_NOTICE_CONFIRMED: "true" };
    expect((await createSaweriaWebhookHandler(persist, flags)(request())).status).toBe(200);
    expect(persist.mock.calls[0]?.[0]).toMatchObject({ visibility: "PUBLIC", publicationPolicyVersion: 2 });
  });
});
