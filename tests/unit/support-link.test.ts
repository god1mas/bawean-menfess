import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import Home from "../../src/app/page";
import AboutPage from "../../src/app/tentang/page";
import { PublicFooter } from "../../src/components/public/public-footer";
import SupportChoicePage from "../../src/app/donatur/dukung/page";

const SUPPORT_URL = "https://saweria.co/baweanmenfess";

describe("Saweria support links", () => {
  it("routes all three support locations through consent choice with secure Saweria links", () => {
    const homepage = renderToStaticMarkup(createElement(Home));
    const about = renderToStaticMarkup(createElement(AboutPage));
    const footer = renderToStaticMarkup(createElement(PublicFooter));

    for (const markup of [homepage, about, footer]) {
      expect(markup).toContain('href="/donatur/dukung"');
      expect(markup).toContain("Dukung Kami");
    }
    const choice = renderToStaticMarkup(createElement(SupportChoicePage));
    expect(choice).toContain(`href="${SUPPORT_URL}"`);
    expect(choice).toContain('target="_blank"');
    expect(choice).toContain('rel="noopener noreferrer"');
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
