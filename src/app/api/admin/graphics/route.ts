import { getAdminAuthorization } from "@/lib/admin-auth";
import { graphicError, graphicPrivateHeaders } from "@/lib/admin-graphic-http";
import { listSavedGraphics } from "@/lib/generated-graphic-service";

export async function GET(request: Request) {
  const access = await getAdminAuthorization(request.headers);
  if (access.kind !== "authorized") return graphicError("Unauthorized.", access.kind === "unauthenticated" ? 401 : 403);
  try {
    return Response.json({ items: await listSavedGraphics() }, { headers: graphicPrivateHeaders });
  } catch { return graphicError("Daftar grafis belum tersedia.", 503); }
}
