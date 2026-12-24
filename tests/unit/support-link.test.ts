import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import Home from "../../src/app/page";
import AboutPage from "../../src/app/tentang/page";
import { PublicFooter } from "../../src/components/public/public-footer";
import SupportChoicePage from "../../src/app/donatur/dukung/page";
import { DonationNotice } from "../../src/components/public/donation-notice";

const SUPPORT_URL = "https://saweria.co/baweanmenfess";

describe("Saweria support links", () => {
  it("routes all three support locations through the donation notice", () => {
    const homepage = renderToStaticMarkup(createElement(Home));
    const about = renderToStaticMarkup(createElement(AboutPage));
    const footer = renderToStaticMarkup(createElement(PublicFooter));

    for (const markup of [homepage, about, footer]) {
      expect(markup).toContain('href="/donatur/dukung"');
      expect(markup).toContain("Dukung Kami");
    }
    const loading = renderToStaticMarkup(createElement(SupportChoicePage));
    expect(loading).toContain("Memuat informasi donasi");
    expect(loading).not.toContain(`href="${SUPPORT_URL}"`);
  });

  it.each(["V1_PENDING", "V2_PRIVATE", "V2_PUBLIC"] as const)("renders the resolved notice and secure actions in %s", (mode) => {
    const choice = renderToStaticMarkup(createElement(DonationNotice, { mode }));
    expect(choice).toContain("Pemberitahuan publikasi donasi");
    expect(choice).toContain("Email dan pesan donasi tetap bersifat pribadi");
    expect(choice).toContain(`href="${SUPPORT_URL}"`);
    expect(choice).toContain('target="_blank"');
    expect(choice).toContain('rel="noopener noreferrer"');
    expect(choice).toContain("Lanjut Donasi");
    expect(choice).toContain('href="/donatur"');
    expect(choice).toContain("Kembali");
    expect(choice).not.toContain("Email Saweria");
    expect(choice).not.toContain("Kode persetujuan");
    if (mode === "V2_PUBLIC") {
      expect(choice).toContain("akan ditampilkan secara otomatis");
      expect(choice).not.toContain("Publikasi otomatis belum aktif");
    } else {
      expect(choice).toContain("Publikasi otomatis belum aktif");
      expect(choice).not.toContain("akan ditampilkan secara otomatis");
      expect(choice).toContain(mode === "V1_PENDING" ? "menunggu peninjauan" : "disimpan privat");
    }
  });

  it("places homepage support directly after the tracking CTA", () => {
    const homepage = renderToStaticMarkup(createElement(Home));
    const trackingPosition = homepage.indexOf("Lacak Menfess");
    const supportPosition = homepage.indexOf('href="/donatur/dukung"');

    expect(trackingPosition).toBeGreaterThan(-1);
    expect(supportPosition).toBeGreaterThan(trackingPosition);
  });

  it("states the voluntary donation boundary on the about page", () => {
    const about = renderToStaticMarkup(createElement(AboutPage));

    expect(about).toContain("Dukung Bawean Menfess");
    expect(about).toContain("Donasi sepenuhnya sukarela");
    expect(about).toContain("tidak memengaruhi moderasi, persetujuan, atau prioritas publikasi menfess");
  });
});
