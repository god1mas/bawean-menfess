# Instagram graphic generator — local implementation

Status: **local implementation; not deployed**. The owner approved a 30-day
generated-PNG retention policy on 13 November 2026. This approval does not
authorize a Production migration, bucket creation, cron change, or deployment.

## Official templates

The five user-provided PNGs were copied byte-for-byte to
`public/templates/menfess/`. All are 1122×1402. Source and destination
SHA-256 digests matched during installation; unit tests pin the digests.

| Category slug | Official file |
| --- | --- |
| `confess` | `confess.png` |
| `curhat` | `curhat.png` |
| `ask-bm` | `ask-bm.png` |
| `connect` | `connect.png` |
| `discuss` | `discuss.png` |

The renderer scales the original template to 1080×1350. On this canvas the
cream panel's approximate safe inner bounds are x=112–968, y=354–1020.
Text begins at x=130 and uses at most 820 pixels of width. The photo is
contained within 700×380 pixels on the first slide only, with controls
clamped to the inner panel. Nothing overlays the original logo, category
header, border, or bottom illustration. Plus Jakarta Sans is bundled from
Google Fonts with its OFL license; the function trace explicitly includes
that font and all template PNGs.

## Current workflow

An authenticated administrator can open **Edit / Generate Post** for a
PENDING or APPROVED menfess. The original category chooses the template;
the original message is copied to a separate editable draft. The editor
can reset the draft, change photo size/position, hide the photo, generate a
preview, and navigate slides. It renders each slide on the server with
Sharp and sends private, no-store PNG bytes to the browser. The preview is
the actual PNG, not an HTML approximation. Measurement-based wrapping and
pagination keep the full draft; no 1000-character input is silently
truncated. PNG and ZIP downloads require the menfess to remain APPROVED at
request time and pass the same administrator authorization and version check.
The download-only path still never persists PNGs. **Generate & Save** is a
separate administrator action that writes to private Storage after a durable
staging row has been created in PostgreSQL.
Publishing to Instagram remains manual. No sender or recipient fields are
invented; only the message body is rendered. The source photo is retrieved
through the existing authorized private-photo service. If an attached
photo cannot be retrieved, generation fails visibly rather than silently
omitting it. Hiding a photo is an explicit editor choice. Existing
PUBLISHED/REJECTED photo cleanup is unchanged; after cleanup, a former
photo may no longer be available for reconstruction.

## Security and limits

- Every image request checks the administrator session and role, exact
  origin, menfess ID, status, and optimistic version. The request body is
  bounded at 4096 bytes; drafts at 1000 characters, source photo at 1 MiB,
  decoded photo at 16 megapixels, and output at 12 slides. Image responses
  have no-store, no-referrer, nosniff, and cookie-vary headers.
- Sender text is escaped before Pango rendering. The editor never receives
  the private Storage path, service-role key, or sender tracking credentials.
  Browser object URLs are revoked when regenerated or closed. ZIP creation
  uses already-compressed PNG bytes and does not contact a server.
- A PostgreSQL fixed-window counter limits each administrator to 60 render
  requests/minute across serverless instances. A shared, process-local
  two-render cap guards preview, download, and save; it is not a distributed
  concurrency semaphore. Save may hold the slot while uploading up to 12
  slides, so production memory and latency still require measurement.
  Fixed windows permit a boundary burst.
- Repeated per-slide requests recompute layout and may be slow on very long
  drafts. Production rendering latency, deployed font availability, and Vercel response-size
  behavior require a protected deployment smoke test.

## Persistent save, deletion, and retention

The proposed additive migration `20261113130000_add_generated_graphics`
creates `generated_graphic`, `generated_graphic_job`, `generated_graphic_audit`,
and a private render-counter table in `app_private`. It does not alter the
approved menfess lifecycle. The independent `menfess-generated` Storage
bucket must be created as **private** before deployment; only server-side
code may receive its service-role key. Do not create a public bucket, signed
public download URL, or browser upload token.

Save stages one metadata row per slide before uploading the immutable PNG
path. On complete upload and unchanged APPROVED/version, it marks slides
ACTIVE; an upload failure or concurrent moderation queues all staged paths
for cleanup. A crashed save leaves STAGED rows for the 15-minute stale-row
reconciler. Successful Storage removal precedes the DELETED metadata
tombstone. A failed or ambiguous Storage response returns to DELETE_PENDING
and is retried. No Storage network call occurs in a database transaction.

All PNGs receive `expires_at = created_at + 30 days`; private download is
denied at expiry even if physical cleanup is delayed. The trigger queues
ACTIVE rows immediately on REJECTED/PUBLISHED and after a hold is released
when expired. A bounded cron pass queues expired assets and removes at most
25 assets per invocation. The daily cron and transient Storage failures mean
**the owner-approved 30-day physical maximum is not yet guaranteed by this
implementation**. The daily cron processes at most 25 Storage removals per
invocation, and Storage or cron outages can create a backlog. This is a
Production-readiness blocker until the owner accepts a documented operational
deletion SLA or a verified cleanup schedule and capacity can meet the strict
maximum. Monitor expired ACTIVE/DELETE_PENDING/CLEANING rows and cron failures.
Legal hold exempts assets until
release. Hold acquisition is blocked while physical deletion is in flight;
retry the hold when cleanup completes. Hold acquisition cancels a pending
bulk assignment so release does not delete an unexpired PNG merely because
it was formerly in a bulk snapshot.

Bulk Delete requires the exact phrase `HAPUS SEMUA PNG`. A short database
transaction snapshots all currently eligible rows into one job; the HTTP
worker deletes at most 25 per step. The job reports deleted, held, failed,
and pending assets; failed Storage operations remain retryable. The separate
audit table is append-only. Bulk Delete never touches menfess, sender photos,
moderation logs, or publication references. Ordinary owner-only menfess
retention now skips any row with non-DELETED generated assets and may remove
only DELETED tombstones immediately before its existing menfess cleanup.

The snapshot assignment is one SQL statement and can be large if stored
graphics grow unexpectedly. Monitor job duration and table size before
production rollout. Runtime-role direct DELETE/TRUNCATE is denied; RLS is
enabled and SECURITY DEFINER functions have empty search paths and restricted
EXECUTE grants. PostgreSQL rate-limit cleanup is opportunistic, not a strict
storage bound.

## Phase 4 deployment checklist (not authorized by this document)

1. Verify the five pinned template hashes and the bundled font license.
2. Run unit, integration, browser, typecheck, lint, Prisma validation, and
   production build checks. Test a protected deployment with controlled
   PENDING and APPROVED records and one private photo; do not use real sender
   content for destructive tests.
3. Verify the traced server bundle contains the templates and font. Confirm
   every PNG is exactly 1080×1350 and the longest permitted draft is fully
   represented across slides without overlap.
4. Verify preview is available while PENDING, download is denied while
   PENDING, and both are denied after REJECTED/PUBLISHED or a version change.
5. On disposable PostgreSQL 17, apply all migrations, test runtime grants,
   legal holds, concurrent save/deletion, partial Storage failures, bulk
   snapshots, and existing text-only/photo retention. Do not test against
   Production data.
6. Obtain separate approval for Git commit/push, Production migration,
   private bucket creation, protected deployment, and any cron frequency
   change. Keep Vercel Authentication on. Apply the migration and verify
   grants/triggers before deploying code that calls the new tables/functions.
7. Before promotion, verify private bucket policies, server-only key,
   no public object URLs, rate-limit response, admin save/download/bulk
   behavior, and cleanup metrics on controlled test records. Establish an
   alert/manual owner procedure for expired assets and Storage retries.

## Verification evidence (13 November 2026, local only)

- `npm run test -- --reporter=dot`: 125/125 unit tests passed after the final
  download-expiry guard and shared render-slot change, including save-route
  backpressure. Re-run this command after any subsequent code change.
- `npm run test:postgres`: 54/54 integration tests passed against a disposable
  PostgreSQL 17 Docker container. The additive migration applied there; tests
  covered runtime grants, 61 concurrent quota calls (60 allowed, one denied),
  legal hold, rejection, owner retention, bulk snapshot, preservation of an
  attached sender-photo row, and a mocked Storage failure followed by retry.
  The mock verified that removal targets only `menfess-generated`; the real
  Storage API was **not** tested
  against a real bucket.
- `npm run test:e2e:postgres`: 10/10 Chromium tests passed on a local Next.js
  server and disposable database, including an actual synthetic administrator
  sign-in, graphic preview, and Bulk Delete confirmation controls. A first
  attempt terminated its database connection before browser results; one
  bounded rerun passed. The browser test does **not** create saved PNGs or
  exercise an external Storage bucket.
- `npm run prisma:validate`, `npm run typecheck`, `npm run lint`, and
  `git diff --check` passed. `npm run build` passed with local placeholder
  variables and no production connection. Next.js 16.4.2 output-file traces
  include the five template PNGs and bundled font in both graphic render
  routes, and the Supabase CA certificate in all new database-backed routes.
- No Production database, Storage, Vercel, Git remote, or deployment was
  modified. Production latency, real Storage permissions/removal semantics,
  Vercel memory limits, and the strict 30-day physical-deletion maximum remain
  unverified. Do not label this feature Production-ready on local tests alone.
