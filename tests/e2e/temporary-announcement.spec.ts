import { expect, test } from "@playwright/test";
import { announcementConfig } from "../../src/config/announcement";

for (const width of [360, 1440]) {
  test(`temporary announcement at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });

    for (const route of ["/", "/kirim"]) {
      await page.goto(route);

      const banner = page.getByRole("complementary", {
        name: "Pengumuman sementara Bawean Menfess",
      });

      if (announcementConfig.enabled) {
        await expect(banner).toBeVisible();
        await expect(banner).toContainText("PENGUMUMAN SEMENTARA");
        await expect(banner).toContainText("Instagram");

        const fits = await banner.evaluate((element) => {
          const rect = element.getBoundingClientRect();
          return rect.left >= 0 &&
            rect.right <= window.innerWidth + 1 &&
            element.scrollWidth <= element.clientWidth + 1;
        });

        expect(fits).toBe(true);
      } else {
        await expect(banner).toHaveCount(0);
      }

      if (route === "/") {
        await expect(
          page.locator("main").getByRole("link", {
            name: /^Kirim Menfess/,
          })
        ).toBeVisible();
      } else {
        await expect(
          page.getByRole("heading", {
            name: "Kirim Menfess",
            exact: true,
          })
        ).toBeVisible();
      }
    }
  });
}