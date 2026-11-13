# Bawean Menfess — backup and recovery preflight

Status (13 November 2026): **synthetic database encryption and restore verified;
Production backup and restore not authorized or performed**. This document covers the application database
before the download-only Instagram Graphic Generator migration. It is not an
instruction to restore directly over the live database.

## Scope and verified local exercise

`app_private` contains Better Auth, categories, menfess, sender-photo metadata,
moderation/audit, retention, rate-limit, and generated-graphic objects. Prisma
history lives separately in `public._prisma_migrations`. The private
`menfess-photos` bucket holds the *bytes* of original sender photos. The
`menfess-generated` bucket is not needed while generated-PNG persistence is
disabled; if it is ever enabled, its objects need a separate Storage backup.
Database dumps include neither bucket's object bytes. A restored photo row
without its corresponding private object is not a complete recovery.

The local exercise `node scripts/test/backup-restore-smoke.mjs` used a new,
network-isolated `postgres:17-alpine` container, PostgreSQL server and
`pg_dump` **17.11**, six repository migrations, and synthetic data only. It
now pins the cached image digest
`postgres@sha256:b0f9560a2de083e2cc7382e75f808c7381a32852a7ec49117deedb300e552b24`
for repeatability; the digest was inspected locally, not downloaded during
Phase 11B. It
produced separate custom-format archives for `app_private` (114,389 bytes;
SHA-256 `0001046f2dfe1bb34fcbde4c317afcdd136ed566140cc09c5c0c263d07631832`)
and `public._prisma_migrations` (2,978 bytes; SHA-256
`e815b754aba45c32857e1766722c1b02539ce1f95e18cc3b4df581f997e33561`).
These are hashes of one disposable synthetic run, not hashes to expect from
future Production archives.
Their transfer hashes matched. `pg_restore --exit-on-error --single-transaction`
restored both into a fresh disposable database. The source/restore comparison
matched all table row counts and row digests, 15 application tables, 187
function/table/trigger/constraint/index/enum/policy inventory entries, six
migration history rows, function definitions, trigger/index definitions,
RLS flags, ownership, and effective table/column privileges. One synthetic menfess,
sender-photo metadata row, generated-graphic row, and admin user were
preserved. The restored `bawean_app` could execute the render limiter but not
execute owner-only retention or directly delete generated assets. A synthetic
`storage.objects` table was deliberately excluded. No real Storage API bytes
or Production data were used. PostgreSQL rewrote equivalent CHECK-expression
casts and implicit owner ACL representation on restore; raw catalog text was
therefore not treated as a byte-for-byte invariant.

The first local attempt revealed that combining `include schema app_private`
and `include table public._prisma_migrations` in one PostgreSQL 17 filter
selected **only** the table. Do not use that combined filter as a backup.
The tested procedure uses two archives. Their snapshots are not simultaneous;
prevent migrations during both dumps. Application rows within the first
archive have one consistent `pg_dump` snapshot. Storage API bytes remain a
separate consistency domain.

Phase 11B repeated the synthetic exercise with Git for Windows GnuPG **2.4.7**.
The script generated a one-run, 32-byte random test passphrase in memory,
passed it to GPG through standard input, encrypted each custom-format archive
with AES-256, decrypted each to a distinct file, checked plaintext SHA-256
against the source and container transfer, and restored from decrypted copies.
The final pinned-image run passed on PostgreSQL 17.11: application archive
114,388 bytes (SHA-256
`8e780eda7822a2c71b1b89e08e94d1123a675db7e0ae9ad9efeedc19306e3433`),
history archive 2,975 bytes (SHA-256
`a2322602b798b0fa6b91b95608e81b0ee3c410e05a9dc68440436588e6209f0e`).
The encrypted files were 17,837 and 1,668 bytes, respectively. Archive hashes
vary between runs. The script passes only a small OS-environment allowlist to
subprocesses; it does not read `.env.local` or hosted credentials. This proves
the synthetic path, **not** recovery of any Production backup. Git's bundled
GPG binary is not individually Authenticode signed; its installation
provenance still needs owner confirmation before handling real data.

## Production prerequisites — separate approval required

1. Identify the exact Supabase project `hqupjaaagwpafeuwyixe`, database
   `postgres`, migration-owner session/direct connection, and pinned CA. Use
   native PostgreSQL **17** `psql`, `pg_dump`, and `pg_restore` where possible.
   They are **not installed in this workstation's PATH**; the local exercise
   used cached Docker `postgres:17-alpine` tools. Before a Production export,
   either install and verify trusted native PostgreSQL 17 client binaries or
   separately validate the pinned Docker client with the exact TLS,
   interactive credential, and archive-mount workflow. Do not use the
   transaction-pooler `bawean_app` runtime credential for a complete dump.
2. Choose an owner-controlled, encrypted destination **outside Git and the
   repository**. On this workstation, C: had about **11.08 GiB free** at
   inspection; Production database and Storage sizes are **not verified**.
   The archive can contain private menfess text, session tokens, password
   hashes, and tracking digests; treat it as highly sensitive even though
   plaintext tracking credentials are not stored in the database.
   Measure them after read-only access is separately authorized. Reserve at
   least enough room for two archives, their encrypted package, a separate
   Storage export if needed, and an isolated restore; do not proceed merely
   because the current free-space figure sounds large. A candidate staging
   location is an owner-controlled directory under `%LOCALAPPDATA%` outside
   the repository, but its volume-encryption state could not be verified:
   `manage-bde -status C:` was denied even on a read-only attempt. Do not put
   plaintext Production dumps there until encryption-at-rest and ACLs are
   verified, or use a reviewed streaming-encryption procedure. No destination
   or offsite upload is approved by this document.
3. The Git installation includes GnuPG 2.4.7, and synthetic AES-256
   encryption/decryption passed. Verify the installed binary's provenance and
   owner-controlled pinentry before using it for real data. Use
   interactive passphrase entry, never a command argument, environment
   variable, source file, log, or chat message. Keep the scratch directory on
   an encrypted local volume, restrict ACLs, and encrypt before any upload.
   Losing the passphrase can make recovery impossible. The synthetic script's
   program-generated passphrase is **not** a Production passphrase method;
   the Production owner must enter and retain their own passphrase securely.
4. Freeze **schema migrations** while the two database archives are taken.
   For a consistent database-plus-Storage recovery point, also quiesce photo
   uploads and deletions or establish a separately reviewed reconciliation
   window. An ordinary logical dump cannot atomically capture Storage bytes.
   Record the current generated-graphics migration checksum and pre-migration
   row counts without printing menfess content, tracking digests, account
   secrets, or photo paths into logs.

## Owner-operated PostgreSQL 17 export, after authorization only

These are command templates, **not executed Production commands**. Obtain
the host, port, and migration-owner username from the verified `DIRECT_URL`
without displaying its password. A direct IPv6 connection or verified
session-pooler port 5432 is suitable; transaction pooling on 6543 is not.
With native libpq, set `PGHOST`, `PGPORT`, `PGUSER`, `PGDATABASE=postgres`,
`PGSSLMODE=verify-full`, and `PGSSLROOTCERT` pointing to the pinned public
CA certificate. Remove any inherited `PGPASSWORD`, `PGSERVICE`, and
`PGPASSFILE` so an implicit target or credential cannot override this
preflight. Do **not** pass a URL
containing a password as a command argument. Use `-W` for an interactive
password prompt. Validate client TLS and hostname with `psql -W -c '\conninfo'`
and a read-only `SELECT current_database(), current_user, version()` before
dumping. Never set `sslmode=disable` or bypass certificate validation.

Read-only preflight queries, with output retained privately and redacted from
reports, include:

```sql
SELECT current_database(), current_user, current_setting('server_version'),
       pg_database_size(current_database());
SELECT count(*) FROM app_private.menfess;
SELECT count(*) FROM app_private.menfess_photo;
SELECT count(*) FROM app_private.auth_user WHERE role = 'admin';
SELECT migration_name, checksum, finished_at, rolled_back_at
  FROM public._prisma_migrations ORDER BY started_at;
SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolreplication,
       rolinherit, rolbypassrls
  FROM pg_roles WHERE rolname = 'bawean_app';
SELECT roleid::regrole, member::regrole
  FROM pg_auth_members WHERE member = 'bawean_app'::regrole;
```

In a private directory outside the repository, run the equivalent of:

```text
pg_dump -W -Fc --strict-names --lock-wait-timeout=5000 \
  --schema=app_private --file=<private-dir>/application.dump
pg_dump -W -Fc --strict-names --lock-wait-timeout=5000 \
  --table=public._prisma_migrations --file=<private-dir>/migration-history.dump
pg_restore --list <private-dir>/application.dump
pg_restore --list <private-dir>/migration-history.dump
```

On PowerShell, put each command on one line instead of using the displayed
Unix-style continuation marker. Confirm the first archive lists the schema,
tables, data, functions, triggers, policies, and ACL entries; confirm the
second lists the Prisma table and data. Compute SHA-256 for both archives,
record tool/server versions and non-sensitive counts, then package and
encrypt the archives plus a redacted manifest. Do not log dump output. Do
not invoke `pg_dumpall --globals-only`: it would collect unrelated
Supabase-managed roles and potentially sensitive role authentication data.
Instead, separately record `bawean_app`'s non-secret attributes, memberships,
schema privileges, and effective grants using read-only catalog queries.
Role passwords are not recoverable from this app-only archive; provision or
rotate them through an approved secure procedure when restoring elsewhere.
With an installed, owner-verified GPG client, package the two dump files and
manifest on encrypted scratch storage and run the equivalent of
`gpg --symmetric --cipher-algo AES256 --no-symkey-cache --output <archive>.gpg
<package>.tar` using **interactive** passphrase entry. Verify decryption of
a copy before considering the archive recoverable. Do not upload plaintext
dumps or the unencrypted package; do not keep them longer than the approved
secure-handling window. Phase 11B verified GPG only with synthetic archives;
the owner-operated passphrase and destination remain unverified.

The two archives intentionally exclude Supabase-managed `auth`, `storage`,
and other platform schemas. They are suitable for an **application-scope**
recovery rehearsal, not a full hosted-project snapshot. Dependencies on
Supabase-managed extensions, roles, or platform objects must be provisioned
and verified on the restore target first. Do not restore these archives onto
an occupied Production database with `--clean`, `--create`, `DROP`, or reset.

## Private Storage export and reconciliation

**Export, after a separate Storage authorization:** quiesce photo upload and
cleanup, then inventory the private `menfess-photos` bucket through the
official Storage API using a server-only, narrowly handled credential.
Recursively enumerate folders with bounded `list` pages until each prefix is
exhausted; record the bucket's privacy/configuration metadata separately.
Compare the complete path inventory against `app_private.menfess_photo`
metadata, including `STAGED`, `ATTACHED`, `DELETE_PENDING`,
`RETENTION_PENDING`, `CLEANING`, and `RETENTION_CLEANED`. A row in a cleanup
state may legitimately have no object; classify it rather than dropping it
from the reconciliation. Resolve any other missing or extra objects before
claiming a complete backup. Download each required object with the private
Storage `download` API, verify byte size and SHA-256 against the row where
available, and record an encrypted integrity manifest. Keep paths and image
bytes out of logs. Stage on a verified encrypted volume or use a reviewed
streaming-encryption workflow; never upload plaintext objects or manifests.
Use bounded concurrency and retries, and fail closed on any unaccounted object.
No Storage export was executed in Phase 11B.

**Restore rehearsal, after separate authorization:** create a *new isolated*
Supabase test project/bucket with private access and equivalent size/MIME
settings; never restore into the existing Production bucket. Decrypt a copy
in controlled staging, upload objects to their recorded paths with
`upsert: false` so duplicates fail instead of overwriting data, and compare
every downloaded byte digest with the encrypted manifest and restored
`menfess_photo` metadata. Verify the isolated bucket denies anonymous reads
and permits only the intended server-side read path. Reconcile missing,
extra, and cleanup-state objects explicitly. The SQL restore alone cannot
recover these bytes, and the Storage export/restore remains **NOT VERIFIED**.
Do not assume a previous zero-row observation remains true. For download-only,
no `menfess-generated` export is needed **if** its bucket/asset inventory is
confirmed empty; otherwise treat it as another private Storage export.
Never copy original photos into a public bucket or a repository artifact.

## Recovery rehearsal and failure handling

After a separately authorized Production backup, decrypt **a copy** in a
disposable PostgreSQL 17 environment. Pre-provision only the required roles:
`postgres` owner and the reviewed non-owner `bawean_app` attributes; provide
the Supabase managed `anon`, `authenticated`, and `service_role` equivalents
needed for ACL replay. Apply `pg_restore --exit-on-error --single-transaction`
to the empty target, first for `application.dump`, then for
`migration-history.dump`. Do not disable triggers/RLS during normal restore.
Verify all row counts and data digests, FK/check/index inventory, RLS,
function ownership/search paths/EXECUTE, runtime grants, migration checksums,
and critical Better Auth/admin reads. Rehydrate synthetic or separately
authorized private photo objects on an isolated Storage target and verify
download authorization plus metadata/object reconciliation. This final
Storage restore is **not yet tested**.

If a dump, encryption, restore, checksum, or reconciliation step fails,
**stop** and retain the encrypted evidence; do not proceed to Production
migration. A failed Production migration may roll back its SQL transaction
while retaining a Prisma failed-history row. Inspect the exact state before
proposing a separately approved `migrate resolve`. A successful migration
has no automatic reverse migration. Prefer a reviewed forward fix or an
isolated restore into a new target followed by a separately approved
cutover; never overwrite live Production data automatically. Database and
Storage backups taken at different times can yield dangling references and
require reviewed reconciliation.

## Post-migration read-only verification (later approval only)

- Reconfirm project/database/role/TLS and the exact generated-graphics SQL
  SHA-256 `575745015c827aee1d88ce99c8b09303ec8915fac6060ab340753e81c5c6c8bd`.
- Verify one finished `20261113130000_add_generated_graphics` Prisma-history
  row with the expected checksum, no new failed row, and four new
  `app_private` tables.
- Verify RLS, six expected triggers, function owner/search paths/EXECUTE,
  the restricted `bawean_app` grants, and the unchanged owner-only retention
  restriction. Compare menfess, sender-photo, audit, and admin counts to the
  fresh pre-migration snapshot; do not print private records.
- Confirm Save and Bulk Delete remain disabled in both UI and server, and
  run only separately approved protected download-only smoke tests. Do not
  call retention cleanup or create Production test records as a migration
  verification shortcut.

Example read-only post-migration catalog checks (not run on Production here):

```sql
SELECT migration_name, checksum, finished_at, rolled_back_at
  FROM public._prisma_migrations
  WHERE migration_name = '20261113130000_add_generated_graphics';
SELECT c.relname, c.relrowsecurity, pg_get_userbyid(c.relowner) AS owner
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'app_private' AND c.relname IN
    ('generated_graphic', 'generated_graphic_job',
     'generated_graphic_audit', 'graphic_render_bucket')
    AND c.relkind = 'r' ORDER BY c.relname;
SELECT p.proname, pg_get_userbyid(p.proowner) AS owner,
       p.prosecdef, p.proconfig
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'app_private' AND p.proname IN
    ('consume_graphic_render_limit', 'queue_expired_graphics',
     'run_retention_cleanup') ORDER BY p.proname;
SELECT c.relname, t.tgname, t.tgenabled
  FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'app_private' AND NOT t.tgisinternal
    AND t.tgname LIKE 'generated_graphic%'
  ORDER BY c.relname, t.tgname;
SELECT has_schema_privilege('bawean_app', 'app_private', 'USAGE') AS schema_usage,
       has_schema_privilege('bawean_app', 'app_private', 'CREATE') AS schema_create,
       has_table_privilege('bawean_app', 'app_private.generated_graphic', 'DELETE') AS graphic_delete,
       has_table_privilege('bawean_app', 'app_private.graphic_render_bucket', 'SELECT') AS bucket_select,
       has_function_privilege('bawean_app', 'app_private.consume_graphic_render_limit(uuid)', 'EXECUTE') AS limiter_execute;
```

**Approval boundary:** this Phase 11A authorizes local synthetic tests and
documentation only. A later Production backup/export, Storage export,
Production migration, push, deployment, or restore each requires its own
explicit authorization. The local restore PASS does not certify a recoverable
Production backup or complete Storage recovery.

References: [PostgreSQL 17 pg_dump](https://www.postgresql.org/docs/17/app-pgdump.html),
[pg_restore](https://www.postgresql.org/docs/17/app-pgrestore.html),
[Supabase database backup limitations](https://supabase.com/docs/guides/platform/backups),
[Supabase Storage download](https://supabase.com/docs/reference/javascript/file-buckets-download),
[Supabase Storage upload](https://supabase.com/docs/reference/javascript/file-buckets-upload),
[Supabase Storage object export options](https://supabase.com/docs/guides/storage/management/download-objects),
[Supabase CLI v3 target change](https://supabase.com/changelog/supabase-cli-v3).
