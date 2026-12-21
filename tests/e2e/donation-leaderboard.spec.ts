import { expect, test } from "@playwright/test";

test("donor pages show private and opt-in paths on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/donatur");
  await expect(page.getByRole("heading", { name: "Teman Kopi Admin" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Bulan ini (WIB)" })).toBeVisible();
  await page.getByRole("button", { name: "Bulan ini (WIB)" }).click();
  await page.getByRole("link", { name: "Dukung via Saweria" }).click();
  await expect(page.getByRole("heading", { name: "Dukung Bawean Menfess" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Donasi privat tanpa kode" })).toHaveAttribute("href", "https://saweria.co/baweanmenfess");
  await expect(page.getByRole("link", { name: "Donasi privat tanpa kode" })).toHaveAttribute("rel", /noopener noreferrer/u);
});

test("opt-in code is issued once and ready to copy before redirect", async ({ page }) => {
  await page.goto("/donatur/dukung");
  await page.getByRole("textbox", { name: "Email Saweria" }).fill("playwright-donor@example.invalid");
  const [response] = await Promise.all([
    page.waitForResponse((response) => response.url().includes("/api/public/donations/consent")),
    page.getByRole("button", { name: "Ya, buat kode persetujuan" }).click(),
  ]);
  expect(response.status()).toBe(201);
  await expect(page.getByLabel("Kode persetujuan")).toContainText(/^BMCONSENT-[A-Za-z0-9_-]{43}$/u);
  await expect(page.getByRole("link", { name: "Lanjut ke Saweria" })).toHaveAttribute("href", "https://saweria.co/baweanmenfess");
  await expect(page.getByRole("button", { name: "Ya, buat kode persetujuan" })).toHaveCount(0);
});

test("unauthenticated donor review is inaccessible", async ({ page, request }) => {
  await page.goto("/admin/donasi");
  await expect(page).toHaveURL(/\/admin\/login$/u);
  const response = await request.post("/api/admin/donations/review", {
    data: { saweriaId: "ba8d4e82-efca-4b90-b28e-3d2e8688954d", action: "PUBLIC", dashboardVerified: true },
  });
  expect(response.status()).toBe(401);
});
