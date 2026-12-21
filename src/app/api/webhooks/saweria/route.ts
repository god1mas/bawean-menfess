import { createSaweriaWebhookHandler } from "@/lib/donations/webhook-handler";
import { persistSaweriaDonation } from "@/lib/donations/repository";

export const runtime = "nodejs";

const handle = createSaweriaWebhookHandler(async (input) => {
  // Disabled and rejected requests never initialize the database.
  const { prisma } = await import("@/lib/prisma");
  return persistSaweriaDonation(prisma, input);
});

export async function POST(request: Request) {
  return handle(request);
}
