import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { SaweriaPayload } from "./payload";

// Provider-defined concatenation, with integer amounts encoded in base 10.
// Only these five fields are signed; message and timestamps are not.
export function verifySaweriaSignature(
  payload: SaweriaPayload,
  signature: string | null,
  key: Buffer,
): boolean {
  if (!signature || !/^[0-9a-f]{64}$/iu.test(signature) || key.length === 0) return false;
  const signed = [
    payload.version, payload.id, String(payload.amount_raw),
    payload.donator_name, payload.donator_email,
  ].join("");
  const expected = createHmac("sha256", key).update(signed, "utf8").digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}
