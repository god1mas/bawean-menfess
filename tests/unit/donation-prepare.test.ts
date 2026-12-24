import { describe, expect, it } from "vitest";
import { prepareSaweriaDonation } from "@/lib/donations/prepare";
import { saweriaPayloadSchema } from "@/lib/donations/payload";

describe("prepare donation", () => {
  it("never persists raw email, unsigned timestamp, or inferred consent", () => {
    const payload = saweriaPayloadSchema.parse({
      version: "2022.01", id: "12345678-1234-1234-1234-123456789abc",
      amount_raw: 5000, donator_name: "Nder", donator_email: "secret@example.test",
      message: "Halo secret@example.test", created_at: "2000-01-01",
    });
    const received = new Date("2026-01-01T00:00:00Z");
    const data = prepareSaweriaDonation(payload, Buffer.from("x".repeat(32)), received);
    expect(data.visibility).toBe("PENDING");
    expect(data.publicationPolicyVersion).toBe(1);
    expect(data.donatedAt).toEqual(received);
    expect(data.identityHash).toHaveLength(32);
    expect(data.amountRaw).toBe(5000);
    expect(JSON.stringify(data)).not.toContain("secret@example.test");
    expect(data).not.toHaveProperty("consentId");
  });
});

describe("V2 donation preparation", () => {
  it("does not manufacture consent or retain the raw email", () => {
    const payload = saweriaPayloadSchema.parse({
      version: "2022.01", id: "12345678-1234-1234-1234-123456789abd",
      amount_raw: 10000, donator_name: "Nder", donator_email: "private@example.test",
    });
    const key = Buffer.alloc(32, 77);
    for (const mode of ["V2_PRIVATE", "V2_PUBLIC"] as const) {
      const prepared = prepareSaweriaDonation(payload, key, new Date(), mode);
      expect(prepared.publicationPolicyVersion).toBe(2);
      expect(prepared.visibility).toBe(mode === "V2_PRIVATE" ? "PRIVATE" : "PUBLIC");
      expect(prepared).not.toHaveProperty("consentId");
      expect(JSON.stringify(prepared)).not.toContain("private@example.test");
    }
  });
});
