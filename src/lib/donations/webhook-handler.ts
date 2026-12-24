import "server-only";
import { donationPublicationMode, loadDonationSecrets, saweriaWebhookEnabled, type DonationEnvironment } from "./environment";
import { saweriaPayloadSchema } from "./payload";
import { verifySaweriaSignature } from "./signature";
import { prepareSaweriaDonation, type PreparedSaweriaDonation } from "./prepare";
import type { DonationIngestResult } from "./repository";

const MAX_BODY_BYTES = 32768;
class BodyTooLarge extends Error {}

async function readBody(request: Request): Promise<unknown> {
  const length = request.headers.get("content-length");
  if (length && (!/^\d+$/u.test(length) || Number(length) > MAX_BODY_BYTES)) throw new BodyTooLarge();
  if (!request.body) throw new Error("Missing body.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new BodyTooLarge();
      }
      chunks.push(value);
    }
    const body = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
    return JSON.parse(body) as unknown;
  } finally {
    reader.releaseLock();
  }
}

function reply(status: number, ok: boolean): Response {
  return Response.json({ ok }, {
    status,
    headers: {
      "Cache-Control": "private, no-store, max-age=0",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

type Persist = (input: PreparedSaweriaDonation) => Promise<DonationIngestResult>;

export function createSaweriaWebhookHandler(
  persist: Persist,
  environment: DonationEnvironment = process.env,
) {
  return async (request: Request): Promise<Response> => {
    if (!saweriaWebhookEnabled(environment)) return reply(404, false);
    if (request.method !== "POST") return reply(405, false);
    if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
      return reply(415, false);
    }
    const signature = request.headers.get("saweria-callback-signature");
    if (!signature || !/^[0-9a-f]{64}$/iu.test(signature)) return reply(401, false);
    try {
      const secrets = loadDonationSecrets(environment);
      let raw: unknown;
      try {
        raw = await readBody(request);
      } catch (error) {
        return reply(error instanceof BodyTooLarge ? 413 : 400, false);
      }
      const parsed = saweriaPayloadSchema.safeParse(raw);
      if (!parsed.success) return reply(400, false);
      if (!verifySaweriaSignature(parsed.data, signature, secrets.streamingKey)) return reply(401, false);
      const prepared = prepareSaweriaDonation(parsed.data, secrets.identityKey, new Date(), donationPublicationMode(environment));
      const result = await persist(prepared);
      return result === "CONFLICT" ? reply(409, false) : reply(200, true);
    } catch {
      // No raw payload, email, signature, secret, DB error, or identity digest
      // in response/log output. A non-2xx lets the provider retry as supported.
      return reply(503, false);
    }
  };
}
