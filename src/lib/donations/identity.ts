import "server-only";
import { createHmac } from "node:crypto";

export function donorIdentityHash(email: string, identityKey: Buffer): Buffer | null {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;
  return createHmac("sha256", identityKey)
    .update("bawean-menfess:donor-email:v1\0", "utf8")
    .update(normalized, "utf8")
    .digest();
}

// Redact conventional email strings, including an email entered into a name
// or message. User-supplied text is still untrusted, not HTML.
export function redactDonorText(value: string, email: string): string {
  let clean = value;
  const address = email.trim();
  if (address) {
    const escaped = address.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    clean = clean.replace(new RegExp(escaped, "giu"), "[email disembunyikan]");
  }
  const redacted = clean.replace(/[^\s<>()@]+@[^\s<>()@]+\.[^\s<>()@]+/gu, "[email disembunyikan]");
  return Array.from(redacted).filter((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code >= 32 && code !== 127 || code === 9 || code === 10 || code === 13;
  }).join("");
}
