export const graphicPrivateHeaders = {
  "Cache-Control": "private, no-store, max-age=0",
  Pragma: "no-cache",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  Vary: "Cookie",
} as const;

export function graphicError(message: string, status: number) {
  return Response.json({ error: message }, { status, headers: graphicPrivateHeaders });
}

export function allowedGraphicOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const configured = [process.env.BETTER_AUTH_URL, process.env.VERCEL_URL && `https://${process.env.VERCEL_URL}`]
    .some((value) => {
      if (!value) return false;
      try { return new URL(value).origin === origin; } catch { return false; }
    });
  if (configured) return true;
  // Next dev may rewrite request.url to an internal hostname while the
  // browser correctly uses the configured Better Auth origin above.
  return process.env.NODE_ENV !== "production" && origin === new URL(request.url).origin;
}

export async function readBoundedGraphicJson(request: Request, maxBytes = 4096): Promise<unknown> {
  if (request.headers.get("content-type")?.split(";", 1)[0] !== "application/json" || !request.body ||
      Number(request.headers.get("content-length") ?? 0) > maxBytes) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) { await reader.cancel(); return null; }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown; }
  catch { return null; }
}
