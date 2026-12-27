import { randomBytes, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import pg from "pg";

// Runs after the ordinary Chromium project so whole-queue transitions cannot
// change fixtures while public tracking / individual moderation tests use them.
test("authenticated bulk approve and publish persist through the real HTTP route", async ({ page }) => {
  test.setTimeout(120_000);
  test.skip(process.env.BAWEAN_DISPOSABLE_DB !== "1", "Requires the disposable PostgreSQL runner.");
  const email = process.env.BAWEAN_TEST_ADMIN_EMAIL;
  const password = process.env.BAWEAN_TEST_ADMIN_PASSWORD;
  const connectionString = process.env.DIRECT_URL;
  if (!email || !password || !connectionString) throw new Error("Disposable configuration missing.");
  const url = new URL(connectionString);
  if (url.hostname !== "127.0.0.1" || url.pathname !== "/bawean_playwright_test" || url.username !== "postgres") throw new Error("Only the disposable Playwright database is permitted.");
  const owner = new pg.Client({ connectionString, ssl: false });
  const ids = Array.from({ length: 25 }, () => randomUUID());
  try {
    await owner.connect();
    for (const id of ids) await owner.query(`
      INSERT INTO app_private.menfess (id, category_id, message, tracking_code_digest,
        tracking_code_key_version, tracking_url_digest, tracking_url_key_version, updated_at)
      VALUES ($1, (SELECT id FROM app_private.category WHERE slug = 'confess'), $2, $3, 1, $4, 1, clock_timestamp())
    `, [id, `Synthetic live bulk ${id}`, randomBytes(32), randomBytes(32)]);
    await page.goto("/admin/login");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Kata sandi").fill(password);
    await page.getByRole("button", { name: "Masuk", exact: true }).click();
    await page.evaluate(() => { const input = document.querySelector<HTMLInputElement>('input[name="password"]'); if (input) input.value = ""; });
    await expect(page.getByRole("heading", { name: "Moderasi menfess" })).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: /Tandai Semua Disetujui \(/u }).click();
    await expect(page.getByRole("dialog", { name: "Setujui semua menfess?" })).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: /^Setujui \d+ menfess$/u }).click();
    await expect(page.getByRole("status")).toContainText("menfess disetujui.");
    expect((await owner.query("SELECT count(*)::int AS count FROM app_private.menfess WHERE id = ANY($1::uuid[]) AND status = 'APPROVED' AND version = 1 AND published_at IS NULL", [ids])).rows[0].count).toBe(25);
    expect((await owner.query("SELECT count(*)::int AS count FROM app_private.moderation_log WHERE menfess_id = ANY($1::uuid[]) AND action = 'APPROVE'", [ids])).rows[0].count).toBe(25);
    await page.getByRole("combobox", { name: "Status", exact: true }).selectOption("APPROVED");
    await page.getByRole("button", { name: /Tandai Semua Dipublikasikan \(/u }).click();
    await expect(page.getByRole("dialog", { name: "Tandai semua sebagai dipublikasikan?" })).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: /^Tandai \d+ dipublikasikan$/u }).click();
    await expect(page.getByRole("status")).toContainText("menfess ditandai dipublikasikan.");
    expect((await owner.query("SELECT count(*)::int AS count FROM app_private.menfess WHERE id = ANY($1::uuid[]) AND status = 'PUBLISHED' AND version = 2 AND published_at IS NOT NULL", [ids])).rows[0].count).toBe(25);
    expect((await owner.query("SELECT count(*)::int AS count FROM app_private.moderation_log WHERE menfess_id = ANY($1::uuid[]) AND action = 'MARK_PUBLISHED'", [ids])).rows[0].count).toBe(25);
    await page.reload();
    await expect(page.getByRole("button", { name: "Tandai Semua Disetujui (0)" })).toBeDisabled();
  } finally { await owner.end(); }
});
