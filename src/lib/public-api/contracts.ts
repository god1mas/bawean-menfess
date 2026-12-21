import { z } from "zod";

export const submissionPayloadSchema = z
  .object({
    idempotencyKey: z
      .string()
      .regex(/^bmi_[A-Za-z0-9_-]{43}$/u, "Identitas permintaan tidak valid."),
    category: z
      .string()
      .trim()
      .min(1, "Kategori tidak valid.")
      .max(32, "Kategori tidak valid.")
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u, "Kategori tidak valid.")
      .optional(),
    message: z
      .string()
      .trim()
      .min(1, "Pesan menfess wajib diisi.")
      .max(1_000, "Pesan menfess maksimal 1.000 karakter."),
    songRequest: z
      .string()
      .trim()
      .max(150, "Request lagu maksimal 150 karakter.")
      .optional()
      .nullable()
      .transform((value) => value || null),
    consent: z.literal(true, {
      error: "Persetujuan moderasi wajib diberikan.",
    }),
  })
  .strict();

export const trackingPayloadSchema = z
  .object({
    token: z
      .string()
      .trim()
      .min(1, "Kode pelacakan wajib diisi.")
      .max(100, "Kode pelacakan tidak valid."),
  })
  .strict();

export type SubmissionPayload = z.infer<typeof submissionPayloadSchema>;
export type TrackingPayload = z.infer<typeof trackingPayloadSchema>;

export type PublicMenfessStatus =
  | "PENDING"
  | "APPROVED"
  | "REJECTED"
  | "PUBLISHED";

export type PublicCategory = {
  slug: string;
  label: string;
};

export type RateLimitScope = "submission" | "tracking" | "admin-login" | "donation-consent";

export type RateLimitDecision = {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
};

export type TrackingCredentialPair = {
  trackingCode: string;
  trackingUrlToken: string;
  trackingPath: string;
  trackingCodeDigest: Buffer;
  trackingCodeKeyVersion: number;
  trackingUrlDigest: Buffer;
  trackingUrlKeyVersion: number;
};

export type SubmissionRepositoryResult =
  | {
      kind: "created" | "replayed";
      credentials: TrackingCredentialPair;
    }
  | { kind: "category-unavailable" | "idempotency-conflict" };
