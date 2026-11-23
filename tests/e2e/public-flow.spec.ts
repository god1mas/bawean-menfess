import { expect, test } from "@playwright/test";
import sharp from "sharp";

const categories = [
  { slug: "confess", label: "Confess" },
  { slug: "curhat", label: "Curhat" },
  { slug: "ask-bm", label: "Ask BM" },
  { slug: "connect", label: "Connect" },
  { slug: "discuss", label: "Discuss" },
];
const trackingCode = "BM-0123-4567-89AB-CDEF-GHJK";
const trackingToken = `bmu_${"a".repeat(43)}`;

test.beforeEach(async ({ page }) => {
  await page.route("**/api/public/categories", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ categories }) }),
  );
});

test("submits an anonymous menfess and copies its one-time credential", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.route("**/api/public/menfess", async (route) => {
    const request = route.request();
    const body = request.postDataJSON();
    expect(body).toEqual({
      category: "curhat",
      message: "Cerita anonim untuk pengujian.",
      songRequest: "Lagu — Artis",
      consent: true,
      idempotencyKey: expect.stringMatching(/^bmi_[A-Za-z0-9_-]{43}$/),
    });
    expect(body).not.toHaveProperty("status");
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        trackingCode,
        trackingPath: `/lacak#t=${trackingToken}`,
      }),
    });
  });

  await page.goto("/kirim");
  await page.getByText("Curhat", { exact: true }).click();
  await expect(page.getByRole("radio", { name: "Curhat" })).toBeChecked();
  await page.getByLabel("Pesan Menfess").fill("Cerita anonim untuk pengujian.");
  await page.getByLabel("Request Lagu (Opsional)").fill("  Lagu — Artis  ");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Kirim Menfess →" }).click();
  await expect(page.getByRole("dialog", { name: "Traktir Admin? 👀" })).toBeVisible();
  await page.getByRole("button", { name: "Lain Kali ya min" }).click();

  await expect(page.getByRole("heading", { name: "Menfess berhasil dikirim." })).toBeFocused();
  await expect(
    page.getByRole("textbox", {
      name: "Kode pelacakan, pilih untuk menyalin manual",
    }),
  ).toHaveValue(trackingCode);
  await page.getByRole("button", { name: "Salin" }).first().click();
  await expect(page.getByRole("button", { name: "Tersalin ✓" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
});

test("shows accessible validation without submitting invalid form", async ({ page }) => {
  let requests = 0;
  await page.route("**/api/public/menfess", (route) => {
    requests += 1;
    return route.abort();
  });
  await page.goto("/kirim");
  await page.getByRole("button", { name: "Kirim Menfess →" }).click();

  await expect(page.getByText("Pilih kategori terlebih dahulu.")).toBeVisible();
  await expect(page.getByText("Pesan menfess wajib diisi.")).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Traktir Admin? 👀" })).toHaveCount(0);
  expect(requests).toBe(0);
});

test("previews, removes, and submits one optional photo as multipart", async ({ page }) => {
  const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: "green" } })
    .png().toBuffer();
  await page.route("**/api/public/menfess", async (route) => {
    expect(route.request().headers()["content-type"]).toContain("multipart/form-data");
    const body = route.request().postDataBuffer();
    expect(body?.includes(bytes)).toBe(true);
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ trackingCode, trackingPath: `/lacak#t=${trackingToken}` }),
    });
  });

  await page.goto("/kirim");
  const input = page.getByLabel("Foto (opsional)");
  await input.setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: bytes });
  await expect(page.getByRole("img", { name: "Pratinjau foto terpilih" })).toBeVisible();
  await page.getByRole("button", { name: "Hapus foto" }).click();
  await expect(page.getByRole("img", { name: "Pratinjau foto terpilih" })).toHaveCount(0);
  await input.setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: bytes });
  await page.getByText("Curhat", { exact: true }).click();
  await page.getByLabel("Pesan Menfess").fill("Foto uji untuk menfess.");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: /Kirim Menfess/ }).click();
  await page.getByRole("button", { name: "Lain Kali ya min" }).click();
  await expect(page.getByRole("heading", { name: "Menfess berhasil dikirim." })).toBeVisible();
});

test("support modal can close without submission and GASSS still sends if the popup is blocked", async ({ page }) => {
  let requests = 0;
  await page.addInitScript(() => {
    const scopedWindow = window as typeof window & { __saweriaOpen?: string[] };
    window.open = ((url, target, features) => {
      scopedWindow.__saweriaOpen = [String(url), String(target), String(features)];
      return null;
    }) as typeof window.open;
  });
  await page.route("**/api/public/menfess", async (route) => {
    requests += 1;
    await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ trackingCode, trackingPath: `/lacak#t=${trackingToken}` }) });
  });
  await page.goto("/kirim");
  await page.getByText("Curhat", { exact: true }).click();
  await page.getByLabel("Pesan Menfess").fill("Pesan tetap utuh.");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Kirim Menfess →" }).click();
  await expect(page.getByRole("dialog", { name: "Traktir Admin? 👀" })).toBeVisible();
  await expect(page.getByRole("button", { name: "GASSS 🔥" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Traktir Admin? 👀" })).not.toBeVisible();
  await expect(page.getByRole("button", { name: "Kirim Menfess →" })).toBeFocused();
  await expect(page.getByLabel("Pesan Menfess")).toHaveValue("Pesan tetap utuh.");
  expect(requests).toBe(0);

  await page.getByRole("button", { name: "Kirim Menfess →" }).click();
  await page.getByRole("button", { name: "GASSS 🔥" }).click();
  expect(await page.evaluate(() => (window as typeof window & { __saweriaOpen?: string[] }).__saweriaOpen)).toEqual([
    "https://saweria.co/baweanmenfess", "_blank", "noopener,noreferrer",
  ]);
  await expect(page.getByRole("heading", { name: "Menfess berhasil dikirim." })).toBeVisible();
  expect(requests).toBe(1);
});

test("failed submission preserves input for retry and does not duplicate a successful request", async ({ page }) => {
  let requests = 0;
  await page.route("**/api/public/menfess", async (route) => {
    requests += 1;
    await route.fulfill({ status: requests === 1 ? 503 : 201, contentType: "application/json", body: requests === 1
      ? JSON.stringify({ code: "SERVICE_UNAVAILABLE", message: "Coba lagi nanti." })
      : JSON.stringify({ trackingCode, trackingPath: `/lacak#t=${trackingToken}` }) });
  });
  await page.goto("/kirim");
  await page.getByText("Curhat", { exact: true }).click();
  await page.getByLabel("Pesan Menfess").fill("Pesan jangan hilang.");
  await page.getByLabel("Request Lagu (Opsional)").fill("Lagu — Artis");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Kirim Menfess →" }).click();
  await page.getByRole("button", { name: "Lain Kali ya min" }).dblclick();
  await expect(page.getByText("Coba lagi nanti.")).toBeVisible();
  await expect(page.getByLabel("Pesan Menfess")).toHaveValue("Pesan jangan hilang.");
  await expect(page.getByLabel("Request Lagu (Opsional)")).toHaveValue("Lagu — Artis");
  expect(requests).toBe(1);
  await page.getByRole("button", { name: "Kirim Menfess →" }).click();
  await page.getByRole("button", { name: "Lain Kali ya min" }).click();
  await expect(page.getByRole("heading", { name: "Menfess berhasil dikirim." })).toBeVisible();
  expect(requests).toBe(2);
});

test("looks up a private tracking link and removes the fragment", async ({ page }) => {
  await page.route("**/api/public/track", async (route) => {
    expect(route.request().postDataJSON()).toEqual({ token: trackingToken });
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "APPROVED" }),
    });
  });

  await page.goto(`/lacak#t=${trackingToken}`);
  await expect(page).toHaveURL(/\/lacak$/);
  await expect(page.getByRole("heading", { name: "Disetujui" })).toBeFocused();
  await expect(page.getByText("Isi pesan dan catatan moderasi tetap privat.")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
});

test("shows a rate-limit response without leaking server details", async ({ page }) => {
  await page.route("**/api/public/track", (route) =>
    route.fulfill({
      status: 429,
      contentType: "application/json",
      headers: { "Retry-After": "120" },
      body: JSON.stringify({
        code: "RATE_LIMITED",
        message: "Terlalu banyak permintaan. Coba lagi setelah beberapa saat.",
        retryAfterSeconds: 120,
      }),
    }),
  );
  await page.goto("/lacak");
  await page.getByLabel("Kode pelacakan").fill(trackingCode);
  await page.getByRole("button", { name: "Lacak Sekarang →" }).click();

  await expect(page.getByText(/Terlalu banyak permintaan/)).toBeVisible();
  await expect(page.getByText(/stack|prisma|postgres/i)).toHaveCount(0);
});

test("keeps the public journey usable at a 390px mobile viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/kirim");

  await expect(page.getByRole("heading", { name: "Kirim Menfess" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Kirim Menfess →" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});
