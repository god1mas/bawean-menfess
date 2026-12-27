import { defineConfig, devices } from "@playwright/test";

const testPort = Number(process.env.BAWEAN_E2E_PORT ?? 3000);
if (!Number.isInteger(testPort) || testPort < 1 || testPort > 65535) {
  throw new Error("Invalid local Playwright port.");
}

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  reporter: "html",
  use: {
    baseURL: `http://127.0.0.1:${testPort}`,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      testIgnore: "**/admin-bulk-live.spec.ts",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "bulk-live",
      testMatch: "**/admin-bulk-live.spec.ts",
      dependencies: ["chromium"],
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: `npm run dev -- -p ${testPort}`,
    url: `http://127.0.0.1:${testPort}`,
    reuseExistingServer: !process.env.CI && process.env.BAWEAN_DISPOSABLE_DB !== "1",
  },
});
