import "server-only";

import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@/generated/prisma/client";
import { donorIdentityHash } from "./identity";
import { DONOR_IDENTITY_KEY_VERSION } from "./environment";

export const HISTORICAL_CSV_HEADER = "transaction_id,amount_raw,donated_at,email";
export const HISTORICAL_CSV_MAX_BYTES = 128 * 1024;
export const HISTORICAL_CSV_MAX_ROWS = 100;

export class HistoricalImportError extends Error {
  constructor(public readonly code: "FORMAT" | "LIMIT" | "CONFLICT", public readonly row: number | null = null) {
    super(`Historical import ${code}${row === null ? "" : ` at row ${row}`}.`);
  }
}

type ImportRow = { transactionId: string; amountRaw: number; donatedAt: Date; email: string | null; row: number };

function csvCells(csv: string): string[][] {
  const rows: string[][] = [];
  let cells: string[] = [];
  let value = "";
  let quoted = false;
  let quoteClosed = false;
  for (let i = 0; i < csv.length; i += 1) {
    const character = csv[i];
    if (quoted) {
      if (character === '"' && csv[i + 1] === '"') { value += '"'; i += 1; }
      else if (character === '"') { quoted = false; quoteClosed = true; }
      else value += character;
      continue;
    }
    if (character === '"') {
      if (value || quoteClosed) throw new HistoricalImportError("FORMAT", rows.length + 1);
      quoted = true;
    } else if (character === ",") {
      cells.push(value); value = ""; quoteClosed = false;
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && csv[i + 1] === "\n") i += 1;
      cells.push(value); value = ""; quoteClosed = false;
      if (cells.some((cell) => cell !== "")) rows.push(cells);
      cells = [];
      if (rows.length > HISTORICAL_CSV_MAX_ROWS + 1) throw new HistoricalImportError("LIMIT");
    } else {
      if (quoteClosed) throw new HistoricalImportError("FORMAT", rows.length + 1);
      value += character;
    }
  }
  if (quoted) throw new HistoricalImportError("FORMAT", rows.length + 1);
  if (value || cells.length) { cells.push(value); rows.push(cells); }
  return rows;
}

export function parseHistoricalCsv(csv: string, now = new Date()): ImportRow[] {
  if (Buffer.byteLength(csv, "utf8") > HISTORICAL_CSV_MAX_BYTES) throw new HistoricalImportError("LIMIT");
  const rows = csvCells(csv.replace(/^\uFEFF/u, ""));
  if (rows[0]?.join(",") !== HISTORICAL_CSV_HEADER || rows.length < 2) throw new HistoricalImportError("FORMAT", 1);
  if (rows.length - 1 > HISTORICAL_CSV_MAX_ROWS) throw new HistoricalImportError("LIMIT");
  const seen = new Set<string>();
  return rows.slice(1).map((cells, index) => {
    const row = index + 2;
    if (cells.length !== 4) throw new HistoricalImportError("FORMAT", row);
    const [rawId, rawAmount, rawDate, rawEmail] = cells;
    const transactionId = rawId?.trim().toLowerCase() ?? "";
    const amountRaw = Number(rawAmount);
    const donatedAt = new Date(rawDate ?? "");
    const email = rawEmail?.trim().toLowerCase() || null;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(transactionId) ||
      seen.has(transactionId) || !/^[1-9]\d*$/u.test(rawAmount ?? "") ||
      !Number.isSafeInteger(amountRaw) || amountRaw > 2147483647 ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u.test(rawDate ?? "") ||
      !Number.isFinite(donatedAt.getTime()) || donatedAt < new Date("2000-01-01T00:00:00Z") || donatedAt > now ||
      (email !== null && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)))) {
      throw new HistoricalImportError("FORMAT", row);
    }
    seen.add(transactionId);
    return { transactionId, amountRaw, donatedAt, email, row };
  });
}

export function historicalImportPreview(rows: ImportRow[]) {
  return rows.map(({ transactionId, amountRaw, donatedAt, email, row }) => ({
    row, transactionId, amountRaw, donatedAt: donatedAt.toISOString(), hasEmail: email !== null, displayName: "Hamba Allah",
  }));
}

function sameHash(left: Uint8Array | null, right: Buffer | null) {
  return left === null || right === null ? left === null && right === null : Buffer.from(left).equals(right);
}

export async function importHistoricalDonations(database: Pick<PrismaClient, "$transaction">, rows: ImportRow[], identityKey: Buffer) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await database.$transaction(async (tx) => {
    let created = 0;
    let duplicates = 0;
    for (const input of rows) {
      const hash = input.email ? donorIdentityHash(input.email, identityKey) : null;
      const existing = await tx.donation.findUnique({
        where: { saweriaId: input.transactionId },
        select: { amountRaw: true, donor: { select: { identityHash: true, identityKeyVersion: true } } },
      });
      if (existing) {
        if (existing.amountRaw !== input.amountRaw || !sameHash(existing.donor.identityHash, hash) ||
          existing.donor.identityKeyVersion !== (hash ? DONOR_IDENTITY_KEY_VERSION : null)) {
          throw new HistoricalImportError("CONFLICT", input.row);
        }
        duplicates += 1;
        continue;
      }
      let donor = hash ? await tx.donor.findUnique({ where: { identityHash: Uint8Array.from(hash) }, select: { id: true, identityKeyVersion: true, legacyPublicId: true } }) : null;
      if (donor && donor.identityKeyVersion !== DONOR_IDENTITY_KEY_VERSION) throw new HistoricalImportError("CONFLICT", input.row);
      if (donor && !donor.legacyPublicId) {
        donor = await tx.donor.update({ where: { id: donor.id }, data: { legacyPublicId: `BL-${randomUUID()}` }, select: { id: true, identityKeyVersion: true, legacyPublicId: true } });
      }
      if (!donor) {
        donor = await tx.donor.create({ data: {
          publicId: `BM-${randomUUID()}`, legacyPublicId: `BL-${randomUUID()}`,
          identityHash: hash ? Uint8Array.from(hash) : null,
          identityKeyVersion: hash ? DONOR_IDENTITY_KEY_VERSION : null,
          displayName: "Hamba Allah",
        }, select: { id: true, identityKeyVersion: true, legacyPublicId: true } });
      }
      await tx.donation.create({ data: {
        donorId: donor.id, saweriaId: input.transactionId, amountRaw: input.amountRaw,
        displayName: "Hamba Allah", message: null, donatedAt: input.donatedAt,
        visibility: "LEGACY_ANONYMOUS", source: "LEGACY_IMPORT",
      }, select: { id: true } });
      created += 1;
    }
    return { created, duplicates, total: rows.length };
      }, { maxWait: 5000, timeout: 60000, isolationLevel: "Serializable" });
    } catch (error) {
      const code = typeof error === "object" && error !== null && "code" in error ? error.code : null;
      if (attempt === 2 || code !== "P2002" && code !== "P2034") throw error;
    }
  }
  throw new Error("Historical import retry exhausted.");
}
