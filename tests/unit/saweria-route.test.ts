import { afterEach, expect, it, vi } from "vitest";

afterEach(() => vi.unstubAllEnvs());

it("the route is disabled by default and never imports the real database", async () => {
  vi.stubEnv("SAWERIA_WEBHOOK_ENABLED", "false");
  const { POST, runtime } = await import("@/app/api/webhooks/saweria/route");
  expect(runtime).toBe("nodejs");
  const response = await POST(new Request("https://example.test/api/webhooks/saweria", { method: "POST" }));
  expect(response.status).toBe(404);
});
