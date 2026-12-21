# Changelog

## [1.2.0] - 2026-12-21

### Added
- Public Teman Kopi Admin leaderboard with all-time and WIB monthly ranking.
- Optional one-time Saweria publication-consent code and manual admin review with atomic audit.
- Separate database rate limit for consent-code issuance; new webhook gifts remain pending.

## [1.1.2] - 2026-12-21

### Changed
- Updated admin donation copy from fuel to coffee.
- Replaced bulk ZIP download with individual PNG downloads.
- Removed Instagram URL input from publication confirmation.


## 1.1.1 — Unreleased

- Render supported emoji as bundled, colored Twemoji SVGs alongside Poppins
  text in generated PNG and ZIP graphics; no runtime CDN requests.
- Preserve the V1.1.0 template, layout, pagination, and text-only rendering.
- Unsupported emoji display a neutral question-mark marker rather than a
  missing-font box. Twemoji artwork is attributed in
  `src/assets/emoji/twemoji/README.md` under CC BY 4.0.

## 1.1.0 — Unreleased

- Replaced category selection and presentation with Universal Menfess while
  preserving the legacy category foreign key and older API payloads.
- Switched old and new menfess graphics to one universal template with
  proportionally contained artwork, local Poppins Regular, adaptive measured
  text, photo containment, and multi-page PNG/ZIP output.
- Kept moderation, tracking, photo limits, security gates, and manual
  Instagram publication unchanged. No production migration or deployment is
  part of this change.
