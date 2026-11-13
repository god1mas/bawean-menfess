import "server-only";

import { prisma } from "@/lib/prisma";

// Atomic PostgreSQL counter: serverless replicas share one fixed window.
// The two-render process-local cap remains as an independent memory guard.
export async function consumeGraphicRenderLimit(adminUserId: string) {
  const [row] = await prisma.$queryRaw<Array<{ allowed: boolean }>>`
    SELECT app_private.consume_graphic_render_limit(${adminUserId}::uuid) AS allowed
  `;
  if (!row) throw new Error("Graphic render limiter returned no decision.");
  return row.allowed;
}
