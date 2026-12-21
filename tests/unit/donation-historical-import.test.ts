import { describe, expect, it, vi } from "vitest";
import { historicalImportPreview, importHistoricalDonations, parseHistoricalCsv } from "../../src/lib/donations/historical-import";

const first = "00000000-0000-4000-8000-000000000001";
const csv = `transaction_id,amount_raw,donated_at,email\n${first},10000,2026-01-01T12:00:00+07:00,donor@example.invalid\n`;

describe("historical donation import", () => {
  it("validates bounded CSV and hides email from preview", () => {
    const rows = parseHistoricalCsv(csv, new Date("2026-12-22T00:00:00Z"));
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(historicalImportPreview(rows))).not.toContain("donor@example.invalid");
    expect(() => parseHistoricalCsv(csv.replace("10000", "0"))).toThrow();
    expect(() => parseHistoricalCsv(csv + csv.split("\n")[1])).toThrow();
    expect(() => parseHistoricalCsv(csv.replace(first, "not-an-id"))).toThrow();
  });

  it("does not mutate an existing matching transaction and rejects a conflicting amount", async () => {
    const rows = parseHistoricalCsv(csv);
    const tx = { donation: { findUnique: vi.fn().mockResolvedValue({ amountRaw: 10000, donor: { identityHash: new Uint8Array(32), identityKeyVersion: 1 } }), create: vi.fn() }, donor: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() } };
    const database = { $transaction: (fn: (value: typeof tx) => Promise<unknown>) => fn(tx) };
    await expect(importHistoricalDonations(database as never, rows, Buffer.alloc(32, 1))).rejects.toMatchObject({ code: "CONFLICT", row: 2 });
    expect(tx.donation.create).not.toHaveBeenCalled();
  });

  it("retries a serialization collision once and returns an idempotent result", async () => {
    const rows = parseHistoricalCsv("transaction_id,amount_raw,donated_at,email\n00000000-0000-4000-8000-000000000002,1000,2026-01-01T12:00:00+07:00,\n");
    const tx = { donation: { findUnique: vi.fn().mockResolvedValue({ amountRaw: 1000, donor: { identityHash: null, identityKeyVersion: null } }) } };
    const transaction = vi.fn().mockRejectedValueOnce({ code: "P2034" }).mockImplementation((fn: (value: typeof tx) => Promise<unknown>) => fn(tx));
    expect(await importHistoricalDonations({ $transaction: transaction } as never, rows, Buffer.alloc(32, 1))).toEqual({ created: 0, duplicates: 1, total: 1 });
    expect(transaction).toHaveBeenCalledTimes(2);
  });
});
