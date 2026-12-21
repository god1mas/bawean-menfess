import "server-only";
import { z } from "zod";

// Saweria signs the original strings, not trimmed or normalized versions.
// Known callback format: YYYY.MM and a UUID transaction identifier.
// Reject unexpected formats; provider concatenation is not independently length-delimited.
export const saweriaPayloadSchema = z.object({
  version: z.string().regex(/^\d{4}\.\d{2}$/u),
  id: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu),
  amount_raw: z.number().int().min(1).max(2147483647),
  donator_name: z.string().max(120).refine((s) => s.trim().length > 0),
  donator_email: z.string().max(254).refine((s) =>
    s === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(s.trim())),
  message: z.string().max(4000).optional().default(""),
  created_at: z.string().max(80).optional(),
  cut: z.number().int().min(0).optional(),
  donator_is_user: z.boolean().optional(),
  type: z.literal("donation").optional(),
});

export type SaweriaPayload = z.infer<typeof saweriaPayloadSchema>;
