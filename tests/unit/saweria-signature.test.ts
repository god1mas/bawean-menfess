import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifySaweriaSignature } from "@/lib/donations/signature";
import { saweriaPayloadSchema } from "@/lib/donations/payload";

const key = Buffer.from("synthetic-streaming-key");
const fixture = saweriaPayloadSchema.parse({
  version: "2022.01", id: "12345678-1234-1234-1234-123456789abc",
  amount_raw: 10000, donator_name: "Nder", donator_email: "Nder@example.test",
  message: "first",
});
const signed = createHmac("sha256", key).update(
  "2022.0112345678-1234-1234-1234-123456789abc10000NderNder@example.test",
).digest("hex");

describe("Saweria signature", () => {
  it("accepts the documented field order", () => {
    expect(verifySaweriaSignature(fixture, signed, key)).toBe(true);
  });
  it("rejects missing, malformed, or wrong signatures", () => {
    for (const value of [null, "", "g".repeat(64), "0".repeat(64), signed + "00"]) {
      expect(verifySaweriaSignature(fixture, value, key)).toBe(false);
    }
    expect(verifySaweriaSignature(fixture, signed, Buffer.from("wrong"))).toBe(false);
  });
  it("rejects a change to any individual signed field", () => {
    for (const patch of [
      { version: "2023.01" }, { id: "22345678-1234-1234-1234-123456789abc" },
      { amount_raw: 20000 }, { donator_name: "Other" }, { donator_email: "other@example.test" },
    ]) expect(verifySaweriaSignature({ ...fixture, ...patch }, signed, key)).toBe(false);
  });
  it("documents that message and time are not authenticated by the signature", () => {
    expect(verifySaweriaSignature({ ...fixture, message: "changed", created_at: "other" }, signed, key)).toBe(true);
  });
});
