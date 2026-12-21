import { describe, expect, it } from "vitest";
import { saweriaPayloadSchema } from "@/lib/donations/payload";

const fixture = {
  version: "2022.01", id: "12345678-1234-1234-1234-123456789abc",
  amount_raw: 10000, donator_name: " Nder ", donator_email: "Nder@example.test",
  message: "Semangat!", type: "donation",
};

describe("Saweria payload", () => {
  it("preserves signed fields exactly", () => {
    expect(saweriaPayloadSchema.parse(fixture)).toMatchObject(fixture);
  });
  it.each([0, -1, 1.5, 2147483648, "10000"])("rejects invalid amount %s", (amount_raw) => {
    expect(saweriaPayloadSchema.safeParse({ ...fixture, amount_raw }).success).toBe(false);
  });
  it("rejects malformed identifiers, names, email and oversized content", () => {
    for (const patch of [
      { id: "x" }, { version: "1" }, { donator_name: " " },
      { donator_email: "invalid" }, { message: "x".repeat(4001) },
      { type: "unknown" },
    ]) expect(saweriaPayloadSchema.safeParse({ ...fixture, ...patch }).success).toBe(false);
  });
  it("accepts missing email identity as an empty string without inventing identity", () => {
    expect(saweriaPayloadSchema.parse({ ...fixture, donator_email: "" }).donator_email).toBe("");
  });
});
