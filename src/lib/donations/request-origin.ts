import "server-only";

export function hasSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host) return false;
  try {
    const parsed = new URL(origin);
    if (parsed.host !== host || parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) return false;
    return process.env.NODE_ENV === "production" ? parsed.protocol === "https:" : parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}
