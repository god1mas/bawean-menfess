import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

test("authorized admin previews and imports synthetic legacy CSV without exposing email", async ({ page }) => {
  test.setTimeout(90_000);
  test.skip(process.env.BAWEAN_DISPOSABLE_DB !== "1", "Requires the disposable PostgreSQL 17 runner.");
  const email = process.env.BAWEAN_TEST_ADMIN_EMAIL;
  const password = process.env.BAWEAN_TEST_ADMIN_PASSWORD;
  if (!email || !password) throw new Error("Disposable administrator credentials are missing.");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Kata sandi").fill(password);
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>('input[name="password"]');
    if (input) input.value = "";
  });
  await expect(page.getByRole("heading", { name: "Moderasi menfess" })).toBeVisible({ timeout: 60_000 });
  await page.goto("/admin/donasi");
  await expect(page.getByRole("heading", { name: "Donatur", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Statistik donasi" })).toBeVisible();
  const id = randomUUID();
  const privateEmail = "phase06-browser@example.invalid";
  const csv = `transaction_id,amount_raw,donated_at,email\n${id},12345,2026-01-01T12:00:00+07:00,${privateEmail}\n`;
  await page.getByLabel("Pilih berkas CSV").setInputFiles({ name: "synthetic.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  const [preview] = await Promise.all([
    page.waitForResponse((response) => response.url().includes("/api/admin/donations/import")),
    page.getByRole("button", { name: "Validasi & pratinjau" }).click(),
  ]);
  expect(preview.status()).toBe(200);
  expect(await preview.text()).not.toContain(privateEmail);
  await expect(page.getByText("1 baris siap diimpor")).toBeVisible();
  await expect(page.locator("body")).not.toContainText(privateEmail);
  await page.getByLabel("Saya telah memeriksa pratinjau").check();
  const [imported] = await Promise.all([
    page.waitForResponse((response) => response.url().includes("/api/admin/donations/import")),
    page.getByRole("button", { name: "Konfirmasi impor" }).click(),
  ]);
  expect(imported.status()).toBe(200);
  expect(await imported.text()).not.toContain(privateEmail);
  await expect(page.getByRole("status")).toContainText("1 dibuat, 0 duplikat dilewati.");
  await page.reload();
  await expect(page.getByText(id)).toBeVisible();
  await expect(page.locator("body")).not.toContainText(privateEmail);
});
