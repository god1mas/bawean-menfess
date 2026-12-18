# Universal Menfess — V1.1.0

Status: implemented locally; focused unit tests, TypeScript, and ESLint passed.
Full test suites, build, and deployment were not run for this change. This
document supersedes the category-based public and graphic
sections of the older project specification.

## Submission and compatibility

- The public form no longer fetches categories or sends a category. The same
  1,000-character message, optional 1 MiB photo, optional 150-character song
  request, consent, HMAC tracking credentials, idempotency, and rate limit
  remain in place.
- The existing database `menfess.category_id` foreign key is **not** removed.
  With no category in the request, the server selects the first active legacy
  category by `sort_order, id` inside the INSERT statement. This is an internal
  compatibility value, not a user-facing classification. If none is active,
  submission fails closed with HTTP 503; there is no database seed or schema
  change in this release.
- Existing category-bearing JSON and multipart API requests remain accepted,
  and the legacy `/api/public/categories` response remains available for older
  clients. The new UI neither calls nor displays it. Existing menfess rows keep
  their original category IDs and remain accessible to moderation and tracking.
- The dashboard no longer queries category counts or exposes category filters,
  labels, or badges. Search, status filtering, pagination, audit logs, and
  moderation transitions are unchanged.

## Graphic rendering

- `universal.webp` is the only active template for old and new menfess. The
  five previous PNG files remain unchanged as backups. The current provided
  `.webp` file contains PNG-encoded bytes; Sharp recognizes it by content.
  Before release, decide whether to replace it with a genuine WebP asset or
  retain it as a server-only source with the misleading extension.
- Sharp contains the source proportionally within 1080 × 1350, without cropping
  or stretching artwork. Text occupies a measured safe interior away from the
  border and quotation marks. Poppins Regular 400 is bundled locally under
  `src/assets/fonts/` with its SIL OFL license and traced into Vercel functions.
  Initial font sizes are 64 / 56 / 48 / 42 / 36 / 32 / 28 px for the approved
  character-count bands. Line height is 1.5 and color is `#0F3D2E`.
- Up to 100 characters are centered horizontally and vertically. Longer
  messages are left-aligned and vertically centered as a block. Newlines and
  Unicode graphemes are retained. Text is measured before wrapping; overflow
  gets another slide. If a pathological input would exceed the existing
  12-slide API limit, generation fails explicitly instead of clipping content.
- Sender photos are contained without cropping and appear only on the first
  slide. The editor previews actual server PNG bytes; PNG and ZIP downloads
  use the same renderer. The existing authorization, version checks, limiter,
  and disabled-by-default persistent Save/Bulk Delete gates are unchanged.

## Release boundary

No production migration is required for this compatibility approach. Before
release, run Prisma validation, typecheck, lint, unit/integration/E2E tests,
production build, visual checks of short/long/photo/emoji examples, and verify
the traced Poppins font and universal template in Vercel. Do not infer PASS
from this local implementation.
