import { describe, expect, it } from "vitest";
import { donorIdentityHash, redactDonorText } from "@/lib/donations/identity";
const key = Buffer.from("i".repeat(32));

describe("donor identity privacy", () => {
  it("normalizes email case and surrounding whitespace", () => {
    expect(donorIdentityHash(" NDER@example.test ", key))
      .toEqual(donorIdentityHash("nder@example.test", key));
  });
  it("distinguishes addresses and independent keys", () => {
    expect(donorIdentityHash("a@example.test", key)).not.toEqual(donorIdentityHash("b@example.test", key));
    expect(donorIdentityHash("a@example.test", key)).not.toEqual(donorIdentityHash("a@example.test", Buffer.from("z".repeat(32))));
  });
  it("does not group missing addresses", () => {
    expect(donorIdentityHash("", key)).toBeNull();
  });
  it("redacts email and preserves ordinary text", () => {
    const result = redactDonorText("Hai NDER@EXAMPLE.TEST, kontak other@example.test", "nder@example.test");
    expect(result).not.toContain("@");
    expect(result).toContain("Hai");
    expect(redactDonorText("Semangat min! ☕", "a@example.test")).toBe("Semangat min! ☕");
  });
});
