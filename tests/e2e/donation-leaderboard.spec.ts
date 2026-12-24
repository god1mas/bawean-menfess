import { expect, test } from "@playwright/test";

test("donor pages show the publication notice and secure donation link on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/donatur");
  await expect(page.getByRole("heading", { name: "Teman Kopi Admin" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Bulan ini (WIB)" })).toBeVisible();
  await page.getByRole("button", { name: "Bulan ini (WIB)" }).click();
  await page.getByRole("link", { name: "Dukung via Saweria" }).click();
  await expect(page.getByRole("heading", { name: "Dukung Bawean Menfess" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Pemberitahuan publikasi donasi" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Lanjut Donasi" })).toHaveAttribute("href", "https://saweria.co/baweanmenfess");
  await expect(page.getByRole("link", { name: "Lanjut Donasi" })).toHaveAttribute("target", "_blank");
  await expect(page.getByRole("link", { name: "Lanjut Donasi" })).toHaveAttribute("rel", /noopener noreferrer/u);
  await expect(page.getByRole("link", { name: "Kembali" })).toHaveAttribute("href", "/donatur");
  await expect(page.getByText("Publikasi otomatis belum aktif.", { exact: false })).toBeVisible();
});

test("new donation flow does not request email or a legacy consent code", async ({ page }) => {
  await page.goto("/donatur/dukung");
  await expect(page.getByRole("heading", { name: "Pemberitahuan publikasi donasi" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Email Saweria" })).toHaveCount(0);
  await expect(page.getByLabel("Kode persetujuan")).toHaveCount(0);
  await page.getByRole("link", { name: "Kembali" }).click();
  await expect(page).toHaveURL(/\/donatur$/u);
});

test("unauthenticated donor review is inaccessible", async ({ page, request }) => {
  await page.goto("/admin/donasi");
  await expect(page).toHaveURL(/\/admin\/login$/u);
  const response = await request.post("/api/admin/donations/review", {
    data: { saweriaId: "ba8d4e82-efca-4b90-b28e-3d2e8688954d", action: "PUBLIC", dashboardVerified: true },
  });
  expect(response.status()).toBe(401);
});
