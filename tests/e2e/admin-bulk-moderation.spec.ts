import { expect, test } from "@playwright/test";

test("bulk dialog previews all pages, cancels safely, blocks double clicks and refreshes after commit", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  test.skip(process.env.BAWEAN_DISPOSABLE_DB !== "1", "Requires disposable PostgreSQL runner.");
  const email = process.env.BAWEAN_TEST_ADMIN_EMAIL;
  const password = process.env.BAWEAN_TEST_ADMIN_PASSWORD;
  if (!email || !password) throw new Error("Disposable admin credentials unavailable.");
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/admin/login");
  const origin = new URL(page.url()).origin;
  const unauthorized = await page.request.post("/api/admin/moderation/bulk", { headers: { origin }, data: { phase: "preview", action: "APPROVE" } });
  expect(unauthorized.status()).toBe(401);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Kata sandi").fill(password);
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await page.evaluate(() => { const input = document.querySelector<HTMLInputElement>('input[name="password"]'); if (input) input.value = ""; });
  await expect(page.getByRole("heading", { name: "Moderasi menfess" })).toBeVisible({ timeout: 60_000 });
  const csrf = await page.request.post("/api/admin/moderation/bulk", { headers: { origin: "https://evil.test" }, data: { phase: "preview", action: "APPROVE" } });
  expect(csrf.status()).toBe(403);
  let pending = 31;
  let approved = 0;
  let published = 0;
  let executions = 0;
  let fail = false;
  let release: (() => void) | undefined;
  await page.route("**/api/admin/moderation?*", (route) => {
    const status = new URL(route.request().url()).searchParams.get("status");
    const total = status === "PENDING" ? pending : status === "APPROVED" ? approved : published;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ stats: { total: 31, pending, approved, published, rejected: 0 }, recentActivity: [], queue: { items: [], total, page: 1, pageSize: 20, pageCount: Math.ceil(total / 20) } }) });
  });
  await page.route("**/api/admin/moderation/bulk", async (route) => {
    const body = route.request().postDataJSON();
    if (body.phase === "preview") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ preview: { action: body.action, count: body.action === "APPROVE" ? pending : approved, token: body.action, expiresAt: new Date(Date.now() + 120_000).toISOString() } }) });
      return;
    }
    executions += 1;
    if (fail) { await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "Data berubah. Lakukan preview lagi." }) }); return; }
    await new Promise<void>((resolve) => { release = resolve; });
    if (body.token === "APPROVE") { approved = pending; pending = 0; } else { published = approved; approved = 0; }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ result: { action: body.token, count: 31, replayed: false } }) });
  });
  await page.reload();
  for (const width of [320, 375, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.getByRole("button", { name: "Tandai Semua Disetujui (31)" }).click();
    const dialog = page.getByRole("dialog", { name: "Setujui semua menfess?" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("di luar halaman pagination aktif dan filter pencarian saat ini");
    await expect(dialog.getByRole("button", { name: "Batal", exact: true })).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (width === 390 || width === 1440) await page.screenshot({ path: testInfo.outputPath(`bulk-approve-${width}.png`) });
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
  }
  expect(executions).toBe(0);
  await page.getByRole("button", { name: "Tandai Semua Disetujui (31)" }).click();
  await page.getByRole("button", { name: "Setujui 31 menfess", exact: true }).dblclick();
  await expect.poll(() => executions).toBe(1);
  await expect(page.getByRole("button", { name: "Menyimpan…", exact: true })).toBeDisabled();
  release?.();
  await expect(page.getByRole("status")).toContainText("31 menfess disetujui.");
  await expect(page.getByRole("button", { name: "Tandai Semua Disetujui (0)" })).toBeDisabled();
  await page.getByRole("combobox", { name: "Status", exact: true }).selectOption("APPROVED");
  await page.getByRole("button", { name: "Tandai Semua Dipublikasikan (31)" }).click();
  await expect(page.getByRole("dialog")).toContainText("tanpa mengunggah ke Instagram");
  fail = true;
  await page.getByRole("button", { name: "Tandai 31 dipublikasikan", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Data berubah");
  expect(published).toBe(0);
  await page.getByRole("button", { name: "Batal", exact: true }).click();
  fail = false;
  await page.getByRole("button", { name: "Tandai Semua Dipublikasikan (31)" }).click();
  await page.getByRole("button", { name: "Tandai 31 dipublikasikan", exact: true }).click();
  await expect.poll(() => executions).toBe(3);
  release?.();
  await expect(page.getByRole("status")).toContainText("31 menfess ditandai dipublikasikan.");
  await expect(page.getByRole("button", { name: "Tandai Semua Dipublikasikan (0)" })).toBeDisabled();
  expect(errors).toEqual([]);
});
