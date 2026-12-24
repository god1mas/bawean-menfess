import { expect, test } from "@playwright/test";

test("homepage places one donor board immediately after hero with spaced responsive actions", async ({ page }) => {
  await page.route("**/api/public/donations?period=*", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ period: "all", month: null, top3: [], top10: [], stats: { total: 0, donationCount: 0, donorCount: 0 }, recent: [] }),
  }));
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    const board = page.getByRole("heading", { name: "Teman Kopi Admin" });
    await expect(board).toBeVisible();
    await expect(page.getByRole("link", { name: "Lihat semua donatur" })).toBeVisible();
    expect(await page.evaluate(() => {
      const hero = document.querySelector("main > section");
      const boardSection = document.querySelector('[aria-labelledby="donation-board-title"]');
      return hero?.nextElementSibling === boardSection?.parentElement;
    })).toBe(true);
    const more = await page.getByRole("link", { name: "Lihat semua donatur" }).boundingBox();
    const support = await page.getByRole("link", { name: "Dukung via Saweria" }).boundingBox();
    expect(more).not.toBeNull();
    expect(support).not.toBeNull();
    if (more && support) {
      expect(Math.abs(more.height - support.height)).toBeLessThan(1);
      if (width < 640) {
        expect(support.y - (more.y + more.height)).toBe(12);
        expect(Math.abs(more.width - support.width)).toBeLessThan(1);
      } else {
        expect(support.x - (more.x + more.width)).toBe(16);
      }
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
});

test("public navigation and podium remain responsive across viewports and donor counts", async ({ page }) => {
  let count = 3;
  await page.route("**/api/public/donations?period=*", async (route) => {
    const period = new URL(route.request().url()).searchParams.get("period");
    const donors = [
      { rank: 1, name: "Donatur Utama", total: 1000000000 },
      { rank: 2, name: "Hamba Allah", total: 1000000000 },
      { rank: 3, name: "Teman Bawean", total: 100 },
    ].slice(0, count);
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ period, month: null, top3: donors, top10: donors, stats: { total: donors.reduce((sum, donor) => sum + donor.total, 0), donationCount: donors.length, donorCount: donors.length }, recent: [] }) });
  });
  for (const width of [320, 375, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/donatur");
    if (width < 1024) await page.locator("summary").click();
    await expect(page.locator('a[href="/donatur"]:visible').filter({ hasText: "Teman Ngopi" }).first()).toBeVisible();
    await expect(page.locator('a[aria-current="page"][href="/donatur"]:visible')).toHaveCount(1);
    await expect(page.getByRole("img", { name: /Peringkat 1/u })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  const bars = page.getByRole("img", { name: /Peringkat [123]/u });
  await expect(bars).toHaveCount(3);
  await expect(bars.nth(0)).toHaveAttribute("aria-label", /Peringkat 2/u);
  await expect(bars.nth(1)).toHaveAttribute("aria-label", /Peringkat 1/u);
  await expect(bars.nth(2)).toHaveAttribute("aria-label", /Peringkat 3/u);
  const firstHeight = await bars.nth(1).evaluate((node) => node.getBoundingClientRect().height);
  const thirdHeight = await bars.nth(2).evaluate((node) => node.getBoundingClientRect().height);
  expect(firstHeight).toBeGreaterThan(thirdHeight);
  await page.getByRole("button", { name: "Bulan ini (WIB)" }).click();
  await expect(page.getByRole("button", { name: "Bulan ini (WIB)" })).toHaveAttribute("aria-pressed", "true");
  for (const donorCount of [2, 1, 0]) {
    count = donorCount;
    await page.reload();
    await expect(bars).toHaveCount(donorCount);
    if (donorCount === 0) await expect(page.getByText("Belum ada teman ngopi di periode ini.")).toBeVisible();
  }
});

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
