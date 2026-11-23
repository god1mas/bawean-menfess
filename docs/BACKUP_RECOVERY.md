# Bawean Menfess — backup and recovery preflight

Status (24 November 2026): **synthetic streamed database encryption and restore verified;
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

An earlier Phase 11B exercise used temporary plaintext files. The finalized
synthetic script instead streams `pg_dump -Fc` output directly into Git for
Windows GnuPG **2.4.7** with AES-256, then streams decrypted bytes directly
into `pg_restore --exit-on-error --single-transaction`. It generates a one-run
32-byte random test passphrase in memory and sends it through a pipe, never
the process command line. No plaintext dump is written to the host or copied
into the container. Source and decrypted byte counts and SHA-256 match before
the restored database is accepted. This synthetic passphrase mechanism is
**not** a Production passphrase procedure.

The final 24 November run passed with the cached, digest-pinned PostgreSQL
**17.11** image. Application archive: 114,383 plaintext-stream bytes, SHA-256
`e090ce2d413d6cfc6c929b95c5dd61b4374fb883279bb50565a90d1b03a24385`;
encrypted file: 17,797 bytes, SHA-256
`19401bc6c654276fa7ad3350e1c06ff793f34cf580ee9438421daf5892bc68de`.
Migration-history archive: 2,979 plaintext-stream bytes, SHA-256
`b61e4ca8e7445e282a499c30303f06be9466631cf5d60a20a20bd4b7bcb5b846`;
encrypted file: 1,630 bytes, SHA-256
`06f617c6973e6d392515631a2220d7ca39f7fe939ddb6d2b2b1bf661e11f161a`.
An independent host hash check matched both encrypted hashes; the staging
directory contained **only** the two `.gpg` files. The restore comparison
matched all 15 application tables, 187 catalog objects (including functions,
triggers, constraints, indexes, enums and policies), six Prisma migration
rows, data digests, RLS flags, ownership, effective table/column rights, and
the least-privilege runtime checks. The synthetic sender-photo metadata and
generated graphic were retained; the synthetic `storage.objects` table was
excluded. Archive hashes vary between runs. The script inherits only an
OS-environment allowlist, not `.env.local` or hosted credentials. This proves
the synthetic path, **not** recovery of any Production backup.

After verification, only the exact final-run archive directory, its separate
GPG home (agent sockets and synthetic keyring state), the empty staging parent,
and its stopped Docker container were removed. Path containment, contents,
and container identity/status were checked first. Older stopped containers and
GPG homes from earlier exercises were deliberately left untouched because
they were not uniquely tied to this run. No plaintext backup remained in the
verified staging directory before cleanup.

## Production prerequisites — separate approval required

1. Identify the exact Supabase project `hqupjaaagwpafeuwyixe`, database
   `postgres`, migration-owner session/direct connection, and pinned CA. Use
   native PostgreSQL **17** `psql`, `pg_dump`, and `pg_restore` where possible.
   They are **not installed in this workstation's PATH or the checked standard
   PostgreSQL 17 installation path**; the local exercise used cached Docker
   `postgres:17-alpine` tools. Before a Production export,
   either install and verify trusted native PostgreSQL 17 client binaries or
   separately validate the pinned Docker client with the exact TLS,
   interactive credential, and archive-mount workflow. Do not use the
   transaction-pooler `bawean_app` runtime credential for a complete dump.
2. Choose an owner-controlled destination **outside Git and the repository**.
   The 24 November synthetic test used a dedicated directory under `%TEMP%`,
   outside `C:\Project\bawean-menfess`, with Windows ACL inheritance disabled.
   Explicit access was limited to the workstation owner, SYSTEM,
   Administrators, and the current `CodexSandboxOffline` test identity. Child
   archives inherited those four entries. This is suitable for **synthetic
   encrypted artifacts only**; it is not owner-exclusive Production staging.
   C: had **19.73 GiB free** at inspection, but Production database and Storage
   sizes are **not verified**.
   The archive can contain private menfess text, session tokens, password
   hashes, and tracking digests; treat it as highly sensitive even though
   plaintext tracking credentials are not stored in the database.
   Measure them after read-only access is separately authorized. Reserve at
   least enough room for two archives, their encrypted package, a separate
   Storage export if needed, and an isolated restore; do not proceed merely
   because the current free-space figure sounds large. For Production, create
   a new owner-exclusive ACL-protected staging location and use a separately
   reviewed streaming-encryption procedure. Volume encryption remains **NOT
   VERIFIED** (`manage-bde -status C:` was denied previously). Do not place
   plaintext Production dumps there. No Production destination or offsite
   upload is approved by this document.
3. The Git installation includes GnuPG 2.4.7, and synthetic AES-256
   encryption/decryption passed. Its binary is not individually Authenticode
   signed; verify installer provenance and
   owner-controlled pinentry before using it for real data. Use
   interactive passphrase entry, never a command argument, environment
   variable, source file, log, or chat message. Restrict ACLs, encrypt before
   any upload, and use an encrypted local volume if plaintext could be
   materialized.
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

The tested **synthetic** operation is two independent binary streams:

```text
pg_dump -W -Fc --strict-names --lock-wait-timeout=5000 --schema=app_private
  [binary stdout] -> GPG AES-256 [binary stdin] -> application.dump.gpg
pg_dump -W -Fc --strict-names --lock-wait-timeout=5000 --table=public._prisma_migrations
  [binary stdout] -> GPG AES-256 [binary stdin] -> migration-history.dump.gpg
```

These are flow diagrams, **not copy-pasteable shell commands**. Do not use a
PowerShell version that converts binary pipeline data to text, and do not
adapt the synthetic script's in-memory passphrase to real data. Before an
authorized Production export, separately verify a byte-preserving native
PostgreSQL 17 client/GPG invocation with owner-controlled interactive
pinentry, certificate-verified TLS, and a restore into an isolated target.
If that invocation cannot be proven, stop: no plaintext-file fallback is
approved by this procedure. Record encrypted-file SHA-256 and archive byte
counts privately. Decrypt to `pg_restore --list` and then restore a copy to
inspect schema, tables, data, functions, triggers, policies, and ACL entries;
never treat an encrypted file's presence alone as proof of recoverability.
Do not log dump output or invoke `pg_dumpall --globals-only`: that would collect unrelated
Supabase-managed roles and potentially sensitive role authentication data.
Instead, separately record `bawean_app`'s non-secret attributes, memberships,
schema privileges, and effective grants using read-only catalog queries.
Role passwords are not recoverable from this app-only archive; provision or
rotate them through an approved secure procedure when restoring elsewhere.
Keep the redacted, non-secret integrity manifest separate from sensitive
contents or encrypt it as well. Verify decryption of a copy before considering
the archive recoverable. Never upload plaintext dumps. Phase 11B verified
GPG only with synthetic archives; the owner-operated passphrase, native
client invocation, and Production staging destination remain unverified.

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

After a separately authorized Production backup, stream-decrypt **a copy**
directly into a disposable PostgreSQL 17 restore environment, without writing
host plaintext. Pre-provision only the required roles:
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

**Approval boundary:** this Phase 11B authorizes local synthetic tests and
documentation only. Approval Gate A requires separately scoped authorization
before **any** Production access; this document does not grant that access.
A later Production backup/export, Storage export,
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
