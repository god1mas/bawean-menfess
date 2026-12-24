import "server-only";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@/generated/prisma/client";
import type { PreparedSaweriaDonation } from "./prepare";

export type DonationIngestResult = "CREATED" | "DUPLICATE" | "CONFLICT";

function equalIdentity(a: Uint8Array | null, b: Uint8Array | null): boolean {
  if (a === null || b === null) return a === b;
  return Buffer.from(a).equals(Buffer.from(b));
}

function retryable(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error &&
    (error.code === "P2002" || error.code === "P2034");
}

export async function persistSaweriaDonation(
  database: PrismaClient,
  input: PreparedSaweriaDonation,
): Promise<DonationIngestResult> {
  // A concurrent unique-key collision rolls back the entire transaction and
  // retries, so duplicate callbacks cannot create extra donors or donations.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await database.$transaction(async (tx): Promise<DonationIngestResult> => {
        const existing = await tx.donation.findUnique({
          where: { saweriaId: input.saweriaId },
          select: {
            source: true, amountRaw: true, displayName: true,
            donor: { select: { identityHash: true, identityKeyVersion: true } },
          },
        });
        if (existing) {
          return existing.source === "SAWERIA_WEBHOOK" &&
            existing.amountRaw === input.amountRaw &&
            existing.displayName === input.displayName &&
            existing.donor.identityKeyVersion === input.identityKeyVersion &&
            equalIdentity(existing.donor.identityHash, input.identityHash)
            ? "DUPLICATE" : "CONFLICT";
        }

        let donor = input.identityHash ? await tx.donor.findUnique({
          where: { identityHash: Uint8Array.from(input.identityHash) },
          select: { id: true, identityKeyVersion: true },
        }) : null;
        if (donor && donor.identityKeyVersion !== input.identityKeyVersion) {
          throw new Error("Donor identity version mismatch.");
        }
        if (!donor) {
          donor = await tx.donor.create({
            data: {
              publicId: `BM-${randomUUID()}`,
              identityHash: input.identityHash ? Uint8Array.from(input.identityHash) : null,
              identityKeyVersion: input.identityKeyVersion,
              displayName: "Hamba Allah",
            },
            select: { id: true, identityKeyVersion: true },
          });
        }

        await tx.donation.create({
          data: {
            donorId: donor.id, saweriaId: input.saweriaId,
            amountRaw: input.amountRaw, displayName: input.displayName,
            message: input.message, donatedAt: input.donatedAt,
            visibility: input.visibility, publicationPolicyVersion: input.publicationPolicyVersion,
            source: "SAWERIA_WEBHOOK",
          },
          select: { id: true },
        });
        await tx.saweriaWebhookEvent.create({
          data: {
            saweriaId: input.saweriaId, status: "PROCESSED",
            processedAt: new Date(),
          },
          select: { id: true },
        });
        return "CREATED";
      }, { maxWait: 5000, timeout: 10000 });
    } catch (error) {
      if (attempt === 2 || !retryable(error)) throw error;
    }
  }
  throw new Error("Donation ingestion retry exhausted.");
}
