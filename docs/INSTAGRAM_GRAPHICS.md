# Instagram graphic generator — local implementation

Status: **local implementation; persistent save and Bulk Delete disabled by default; not deployed**. The owner approved a 30-day
generated-PNG operational retention target on 13 November 2026. This approval does not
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
The download-only path never persists PNGs and does not use the
`menfess-generated` bucket. It **does** call
`app_private.consume_graphic_render_limit`, which exists only in the
unapplied `20261113130000_add_generated_graphics` migration. Therefore
download-only rendering is not deployable against the current Production
schema merely by leaving persistence disabled. **Generate & Save** is a
separate administrator action that writes to private Storage after a durable
staging row has been created in PostgreSQL. It and Bulk Delete require the
server-only `GENERATED_GRAPHIC_PERSISTENCE_ENABLED=true` switch; the default
is off, enforced in both UI and POST handlers. Do not turn it on before the
private bucket, migration, cleanup schedule, and isolated real-Storage tests
have been approved and verified. Existing cleanup and single-asset recovery
remain callable when the switch is off.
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
denied at expiry even if physical cleanup is delayed. The database function
queues eligible ACTIVE assets at day 27 (three days before expiry), while a
REJECTED/PUBLISHED transition queues them immediately. Releasing a hold queues
an asset if it is already at day 27 or terminal. A daily cron invocation
processes up to four 25-object global batches, plus up to one 25-object open
Bulk Delete job batch. It reports `eligible`, `overdue`, `heldExpired`, and
`retrying` counts; an overdue, unheld backlog or deletion failure returns 503.
PNG cleanup still runs if the separate sender-photo reconciliation fails;
the overall endpoint returns 503 and reports that photo failure.
Failures have a five-minute retry backoff and stale claims are reclaimed after
15 minutes. A claim timestamp prevents an old worker from overwriting the
result of a newer worker. Storage network calls occur outside transactions.

The 30-day figure is a **target, not a guaranteed physical deletion SLA**.
Daily scheduling, bounded batches, Vercel function duration, Deployment
Protection, outages, and Storage failures can all delay physical removal.
An error-free Storage API removal response is required before metadata
becomes DELETED; whether an already-missing object returns such a response
still needs a real isolated-Storage test. Alert on any non-held
`overdue > 0`, repeated 503s, or a rising `eligible`/`retrying` count; the
owner must investigate and re-run approved cleanup before backlog grows.
Legal holds are excluded from automatic deletion and counted separately.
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

The production `vercel.json` declares `GET /api/internal/photo-cleanup` at
03:00 UTC daily. Vercel sends `Authorization: Bearer <CRON_SECRET>` to the
production endpoint; the handler rejects missing/short/incorrect secrets
before any database or Storage work. Vercel's Cron Jobs support Deployment
Protection, but this project's protected invocation has **not** been observed
after deployment. Verify the scheduled request reaches the handler while
Vercel Authentication remains enabled for all deployments. Do not disable
protection or create an automation bypass merely to make cron pass. If the
protected schedule does not reach the handler, stop persistence rollout and
choose a separately approved secure scheduling mechanism. [Vercel Cron Jobs](https://vercel.com/docs/cron-jobs),
[Vercel Deployment Protection](https://vercel.com/docs/deployment-protection).

Real Supabase Storage operations remain **NOT VERIFIED**. On 13 November 2026,
official Supabase CLI v3.1.0 and v2.122.1 release archives were downloaded
into a disposable Bawean-only workspace and matched the SHA-256 digests
published with their GitHub releases. Both initialized isolated local
projects with unique IDs and dynamic ports. Neither bounded Docker startup
reached a ready Storage endpoint, so no upload, download, deletion, or
authentication result can be claimed. The CLI requested uncached GHCR images;
an explicit Auth-image pull succeeded, so the exact startup blocker is not
established. A different application's running local Supabase stack was not
reused or changed. PostgreSQL integration tests mock the Storage API and
therefore cannot establish real Storage missing-object, private access,
upload, download, or partial-failure behavior. This blocks enabling
persistence. The local `.env.local` has no persistence flag, so the default
is off; this does not verify the Production environment's flag.

The existing cleanup route also invokes generated-graphics queries even when
the persistence switch is off, because it must continue retrying previously
saved assets if an operator later disables new saves. Deploying this route
before its migration would make the scheduled cleanup request fail; do not
use the disabled Save/Bulk Delete controls as a substitute for schema
compatibility.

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
6. In an **isolated** Supabase project or local Supabase stack, test a private
   `menfess-generated` bucket with synthetic PNGs: service-role upload,
   authorized server-side download, anonymous denial, delete/re-delete,
   missing-object behavior, failed upload, failed delete, and retry. Never use
   Production or another application's bucket for these tests.
7. Obtain separate approval for Git push, Production migration, private bucket creation,
   protected deployment, cron configuration, and enabling the persistence
   switch. Keep Vercel Authentication on. Apply the migration and verify
   grants/triggers before deploying code that calls new tables/functions.
   The download-only render route requires the migration's render limiter,
   and the cleanup route requires its generated-graphics tables even with
   persistence off. If a migration-free download-only release is desired,
   first approve and verify a separate durable limiter/cleanup compatibility
   change; do not fall back to process-local counters alone.
8. On a protected deployment, verify `CRON_SECRET` is Production-scoped,
   the actual scheduled invocation reaches the handler, private bucket
   policies and server-only key are correct, no public object URLs are used,
   and save/download/bulk/cleanup work on synthetic records. Establish an
   owner alert/manual retry procedure for `overdue > 0` and repeated failures.
   Do not enable persistent save until all checks pass. Local endpoint tests
   do not verify Vercel's scheduled delivery: Cron Jobs target only the
   production deployment serving the domain. To prove scheduled execution
   without changing this project's Production deployment, use a separately
   approved isolated Vercel project with Deployment Protection enabled.

## Verification evidence (13 November 2026, local only)

Phase 9 follow-up: 131/131 unit tests, 58/58 disposable PostgreSQL 17
integration tests, and 10/10 local Chromium tests PASS. The first browser
run lost its disposable database connection before test execution; one
bounded rerun passed. Prisma validation, TypeScript, standard ESLint, and
production build with an example HTTPS origin and unreachable local database
URL PASS. The finalization build was repeated successfully on 13 November
2026. Save and Bulk Delete POST handlers return 503 while the server-only
flag is off; their UI action buttons are disabled. Read-only saved-image
management remains visible, but requires the same migration if opened.
Real Storage API testing and actual protected scheduled invocation remain
**NOT VERIFIED**; the persistence feature gate stays off. Download-only
rendering is bucket-independent but **not** migration-independent, and the
cleanup route is also migration-dependent. This blocks deployment of the
current generator code to the unmigrated Production database.

Phase 8 verification (latest local changes; no Production changes):

- 131/131 unit tests PASS; 58/58 isolated PostgreSQL 17 integration tests
  PASS; 10/10 authenticated local Chromium tests PASS. The integration suite
  covers day-27 queueing, legal-hold release, stale-claim concurrency,
  failed-delete retry, and original sender-photo/menfess preservation.
- Prisma validation, TypeScript, standard ESLint, and `git diff --check` PASS.
  Production build PASS with an HTTPS example origin and deliberately
  unreachable local database URL. The first build attempt failed because
  the development `.env.local` uses an HTTP Better Auth URL, which the
  production configuration correctly rejects. No Production database query
  was made by the successful build.
- The PostgreSQL 17 integration runner applied the revised, unapplied
  generated-graphics migration on a disposable local database. Its SHA-256
  is `575745015c827aee1d88ce99c8b09303ec8915fac6060ab340753e81c5c6c8bd`.
- Real isolated Supabase Storage and deployed protected cron invocation:
  **NOT VERIFIED**. Persistence must remain disabled.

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
