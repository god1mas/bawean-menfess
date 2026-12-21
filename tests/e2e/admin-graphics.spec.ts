import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

test("authenticated administrator can preview a graphic and reach private PNG controls", async ({ page }) => {
  test.setTimeout(90_000);
  test.skip(process.env.BAWEAN_DISPOSABLE_DB !== "1", "Requires the disposable PostgreSQL 17 runner.");
  const email = process.env.BAWEAN_TEST_ADMIN_EMAIL;
  const password = process.env.BAWEAN_TEST_ADMIN_PASSWORD;
  if (!email || !password) throw new Error("Disposable administrator credentials are missing.");

  await page.goto("/admin/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Kata sandi").fill(password);
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  // The form already captured FormData; scrub the synthetic secret from
  // Playwright's failure DOM snapshot while the dev server compiles.
  await page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>('input[name="password"]');
    if (input) input.value = "";
  });
  await expect(page.getByRole("heading", { name: "Moderasi menfess" })).toBeVisible({ timeout: 60_000 });

  await page.getByRole("button", { name: /Isolated administrator graphic preview/ }).click();
  await expect(page.getByRole("heading", { name: "Detail kiriman" })).toBeVisible();
  await page.getByRole("button", { name: "Edit / Generate Post" }).click();
  await expect(page.getByRole("heading", { name: "Edit / Generate Post" })).toBeVisible();
  await page.getByRole("button", { name: "Generate Post", exact: true }).click();
  await expect(page.getByRole("img", { name: /Pratinjau grafis slide 1/ })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Generate & Save privat" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Unduh PNG ini" })).toBeDisabled();
  await page.getByRole("button", { name: "Tutup" }).click();

  // Only approved menfess can be downloaded. This transition is confined to
  // the disposable test database created by the runner.
  await page.getByRole("button", { name: "Setujui", exact: true }).click();
  await page.getByRole("button", { name: "Ya, setujui" }).click();
  await page.getByRole("combobox", { name: "Status" }).selectOption("APPROVED");
  await page.getByRole("button", { name: "Terapkan pencarian" }).click();
  await page.getByRole("button", { name: /Isolated administrator graphic preview/ }).click();
  await page.getByRole("button", { name: "Edit / Generate Post" }).click();
  await page.getByRole("button", { name: "Generate Post", exact: true }).click();
  await expect(page.getByRole("button", { name: "Unduh PNG ini" })).toBeEnabled({ timeout: 30_000 });
  const [pngDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Unduh PNG ini" }).click(),
  ]);
  expect(pngDownload.suggestedFilename()).toMatch(/\.png$/);
  expect((await readFile(await pngDownload.path())).subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  const [allPngDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Unduh semua PNG" }).click(),
  ]);
  expect(allPngDownload.suggestedFilename()).toMatch(/\.png$/);
  expect((await readFile(await allPngDownload.path())).subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  await page.getByRole("button", { name: "Tutup" }).click();

  await page.getByRole("button", { name: "Kelola PNG tersimpan" }).click();
  await expect(page.getByRole("heading", { name: "PNG tersimpan" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Hapus PNG yang memenuhi syarat" })).toBeDisabled();
  await page.getByLabel("Ketik HAPUS SEMUA PNG untuk konfirmasi").fill("HAPUS SEMUA PNG");
  await expect(page.getByRole("button", { name: "Hapus PNG yang memenuhi syarat" })).toBeDisabled();
  await expect(page.getByText("Bulk Delete belum diaktifkan.", { exact: false })).toBeVisible();
  // Do not start a destructive job in this browser smoke test.
});
