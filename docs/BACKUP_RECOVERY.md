# Bawean Menfess — backup and recovery preflight

Status (25 November 2026): **Phase 12C refreshed Production application-database
backup and isolated PostgreSQL 17.11 restore verified; revised Approval Gate B
subsequently applied the two approved migrations. Awaiting Gate C release review.**
The older Phase 12B.3 archive set remains intact. This document
covers the application database before the download-only Instagram Graphic
Generator migration. It is not an instruction
to restore directly over the live database. No Production migration is
authorized by this backup or this document.

## Prior Phase 12B.3 Production backup (preserved)

The separately authorized Phase 12B.3 run used one held PostgreSQL snapshot
for both `app_private` and `public._prisma_migrations`. Each binary dump was
streamed directly into GPG AES-256 encryption; no plaintext dump was written
to the host. Both subprocess pipelines completed, the encrypted SHA-256 hashes
matched the run manifest, and both archives decrypted and restored into an
isolated PostgreSQL 17.11 database. The restore verified 11 application tables,
6 migration-history rows with no unresolved migration, 248 menfess, 1 admin,
RLS, triggers, functions, constraints, representative grants, and runtime-role
restrictions. The manifest filename/state `PENDING_ISOLATED_RESTORE` records
the runner's pre-restore handoff, not the final result; the subsequent isolated
restore PASS supersedes that provisional label. Do not edit the manifest to
retroactively imply the runner verified its own restore.

This prior archive set remains in the owner-restricted local Phase 12A staging
directory, outside this repository, at
`production-INCOMPLETE-agDkS9`:

| Archive | Bytes | SHA-256 |
| --- | ---: | --- |
| `application.dump.gpg` | 94,623 | `08bbe49b64515d0d5ca43903eff7f0c3be4861ee6181a9386fcddbaa9c63d1e0` |
| `migration-history.dump.gpg` | 2,469 | `e91f753bb130f970b798d2dc9114541f061f45df3d18a30fb8e9c5e90d9beca9` |

On 25 November the prior files were rehashed and matched their manifest.
They were not moved, overwritten, or deleted during the Phase 12C refresh.

## Phase 12C refreshed Production backup (verified)

The owner separately authorized **one** new Production export attempt. The
unchanged runner at commit `a24bd196441ec86927161909af5974178b28171d`
created a separate unique run directory outside the repository:
`%LOCALAPPDATA%\BaweanMenfess\Phase12A-Staging\production-INCOMPLETE-DobnkO`.
Its manifest timestamp is **2026-11-24 21:01:39 UTC** (25 November,
04:01:39 WIB); the unique directory name itself is not timestamp-formatted.
This is the final timestamped evidence for associating the archive set with
the run. The runner used one held, read-only `REPEATABLE READ` exported
snapshot for both `app_private` and `public._prisma_migrations`, streamed the
two PostgreSQL 17.11 dumps directly into GPG AES-256, and reported successful
subprocess completion. No plaintext dump was written to the host.

| Refreshed archive | Bytes | SHA-256 |
| --- | ---: | --- |
| `application.dump.gpg` | 95,226 | `96b1e0958f03c6dbdeae41de25a755fef49bb14761ee5a2683e14cfcdac21544` |
| `migration-history.dump.gpg` | 2,471 | `c546bdd6fe1082c6c4e945d332b4ed450ba38a30ccabcb9fc2fde115c97a1066` |

Both encrypted-file hashes matched the manifest after the run. Owner-operated
GPG Pinentry decrypted both streams; their pre-encryption byte counts and
SHA-256 digests matched the runner's manifest, and both `pg_restore` processes
exited **0**. An isolated PostgreSQL **17.11** container with `--network none`
restored 11 application tables, **250** menfess, **496** moderation logs,
**1** admin, **0** sender-photo rows, and all **6** Prisma-history records
(5 successful, 1 historically rolled back, 0 unresolved). It verified 2 RLS
tables, 14 functions, 13 noninternal triggers, 46 constraints, valid indexes
and constraints, no orphan moderation logs, and no runtime ability to create
in `app_private`, update moderation logs, or read Prisma history. The disposable
restore container and only the two newly created temporary GPG homes were
removed after verification; **both encrypted archive sets remain untouched**.
The new run directory contains only its two `.gpg` files and the manifest—no
plaintext dump, `.partial`, or `.incomplete` file. Its manifest state
`PENDING_ISOLATED_RESTORE` is a pre-restore handoff label, superseded by this
separate restore PASS; the manifest itself was not renamed or edited.

Both backup snapshots reside on the **same local device**. The refresh narrows
the recovery-point gap (the old snapshot had 248 menfess; the new one has
250), but it does **not** provide independent or offsite redundancy. Disk
failure, device loss, ransomware, corruption of both sets, or loss of the
owner-held GPG passphrase can still defeat recovery. The owner confirmed they
saved the new passphrase securely outside chat; its long-term availability is
their responsibility and cannot be independently verified here. Neither
database archive contains Supabase Storage object bytes. The private sender-photo bucket was
observed with zero objects during earlier preflight, but any later objects
require separate recovery. The owner elected to skip Google Drive upload; it
is not a new prerequisite imposed here. No archive was uploaded, moved, or
deleted. Any Production migration still requires separate Approval Gate B.

### Phase 12C pre-export read-only gate (25 November 2026)

The approved Production project `hqupjaaagwpafeuwyixe` still reports database
`postgres`, PostgreSQL **17.11**, certificate-authorized TLS, and server-side
SSL on the direct owner connection. Read-only migration-history inspection
found five successful records matching the committed local migration files,
one **rolled-back historical** initial-migration record, and **zero unresolved**
records. Neither pending migration is applied. The new generated-graphic
tables and nullable `song_request` column are absent, as expected. The
read-only check observed **250** menfess and **1** admin; this is a later
observation, not the 248-row backup snapshot or a promise that live data is
static. Data created or changed after the backup snapshot is **not** captured
by that archive; restoring it as a rollback could lose subsequent changes.
No Production write or migration was run during this inspection.

| Pending migration | Local SHA-256 | Review |
| --- | --- | --- |
| `20261113130000_add_generated_graphics` | `575745015c827aee1d88ce99c8b09303ec8915fac6060ab340753e81c5c6c8bd` | Additive new tables, RLS/grants/functions/triggers; also replaces the owner-only retention function, so post-migration permission and behavior checks are mandatory. |
| `20261123130000_add_song_request` | `5bc6260afb4cc8630256420591d66eba65813df84e285e7fe44d690c505e4713` | Nullable `VARCHAR(150)` column and runtime INSERT grant; existing rows remain valid. |

Both files are transaction-wrapped. The graphic migration contains data-
deletion statements **inside** the replaced retention function body, but
does not call that function as part of migration. No top-level `DROP`,
`TRUNCATE`, or data-deletion operation was found in either pending migration.
Schema locks, privilege/function replacement errors, and failure recovery
remain real risks; a successful local rehearsal cannot guarantee the hosted
migration will succeed. If approved later, apply in order, stop after any
failure, and do not reset or edit Prisma history automatically.

Local compatibility evidence: PostgreSQL 17 disposable integration tests
**60/60**, unit tests **135/135**, Playwright against a disposable database
**12/12**, Prisma schema validation, TypeScript, ESLint, and a Production build
with non-Production placeholder configuration all passed. The first build
attempt used an HTTP placeholder for `BETTER_AUTH_URL` and correctly failed
the HTTPS production-origin guard; rerunning with an HTTPS placeholder passed.
These results do not test the actual future hosted deployment. Download-only
rendering depends on the graphic migration's database rate limiter, whereas
persistent Save and Bulk Delete stay disabled unless separately configured.
The restored backups are application-scope recovery points only; their shared
local device and lack of Storage bytes remain explicit residual risks. This
review does **not** constitute Approval Gate B or authorize Production change.

## Historical Phase 12B first attempt — blocked, no recoverable backup

The owner authorized read-only Production access, two encrypted archives, and
an isolated restore, but not Storage export, Production writes, migration,
deployment, or Git push. On 24 November 2026 the pinned PostgreSQL **17.11**
client reached the **approved direct hostname**
`db.hqupjaaagwpafeuwyixe.supabase.co` as database/role `postgres` with
`PGSSLMODE=verify-full`, `PGGSSENCMODE=disable`, the fingerprint-pinned CA,
and TLS 1.3. The direct endpoint required Docker host networking because
Docker bridge networking had no IPv6 route. The local migration-owner password
was supplied over process stdin; it was not placed in command arguments or
printed. Read-only checks observed database size **12,850,867 bytes**, **11**
`app_private` tables, **6** Prisma-history rows with **0** unresolved entries,
**247** menfess, **0** sender-photo metadata rows, and **1** administrator.
These are observations at preflight time, not a permanent inventory.

The owner-only staging ACL was rechecked and the directory was empty; C: had
**19.76 GiB** free. GPG 2.4.7 successfully encrypted and decrypted synthetic
text using owner-entered Windows pinentry. The owner confirmed they would
retain a new Production passphrase independently; none was provided in chat.
A PostgreSQL exported snapshot was successfully imported by a second
read-only direct connection, which saw **247** menfess and **6** migration
rows. Thus a common snapshot is technically possible on this direct endpoint.

The actual two-archive run began at **2026-11-24 04:15:16 UTC**. The first
`pg_dump --snapshot` → GPG pipeline failed with `Premature close` before an
encrypted archive was created. The orchestration reported the stream error
before the individual subprocess exit diagnostics. The owner later confirmed
that GPG Pinentry opened and they entered a passphrase. That rules out a
failure to open the dialog, but does **not** establish whether `pg_dump`, GPG
after passphrase entry, Docker I/O, or their pipe closed first. The second archive
was **not attempted**, no isolated restore was started, and no Production
write occurred. The exact run directory was inspected: it held only a GPG
agent directory, with **zero** `.gpg` archives and **zero** plaintext dump
candidates. That agent directory was removed after confirming no encrypted
evidence existed; that failed run's staging was empty again. No Production
backup could be claimed **from that first attempt**. A later Phase 12B.3 run
created and restored the archive set described above.

**Do not retry the failed export unchanged.** Phase 12B.1 repaired and rehearsed the
streaming stage locally, but the first Production failure's subprocess exit
status was not preserved. Its exact underlying cause remains unknown. A later
retry must recheck TLS/snapshot preflight and use the approved direct hostname
and one held exported snapshot for both archives. The old owner-operated
session-pooler template later in this document is superseded and removed.
The later, separately authorized Phase 12B.3 attempt satisfied the two-archive
isolated-restore condition; it does not itself authorize a Production migration.

## Phase 12B.1 local streaming diagnosis — synthetic only

`scripts/test/backup-stream-pipeline.mjs` now captures each child process's
exit code, signal, spawn error, bounded stderr category and truncation flag,
plus a separate stream error and timeout. It does **not** print raw stderr,
which might contain connection or private object details. A failed pipe kills
both children, waits for their final status, removes the exact `.partial`
output, and never publishes a final `.gpg` name. On success it hashes the
partial encrypted archive before atomically renaming it to `.gpg`. A unique
output directory and pre-spawn existence checks prevent accidental overwrite.

The synthetic PostgreSQL 17.11 exercise passed twice with the corrected
pipeline: once with a generated one-run test passphrase, and once with the
owner using real Windows GPG Pinentry interactively. Both encrypted archives
decrypted and restored into an isolated database. Source/restored row digests,
15 application tables, 187 catalog objects, six synthetic Prisma history rows,
RLS and effective grants matched. Controlled real `pg_dump` and GPG failures
were rejected without final or partial archives. Four additional injected
process/stream tests covered failed dump, failed encryption, early consumer
closure, and timeout; all rejected without final or partial archives. None of
these tests accessed Production, and none proves that the historical
`Premature close` will not recur over the Production network path.

The tested local commands were `node scripts/test/backup-restore-smoke.mjs`,
`node scripts/test/backup-restore-smoke.mjs --interactive-gpg`, and
`node --test scripts/test/backup-stream-pipeline.test.mjs`. The interactive
mode must never be used with Production through this synthetic test script.
The Phase 12B.2 exact-target runner and shared-snapshot exercise are described
below. Neither this documentation nor the local exercise authorizes a
Production retry.

## Phase 12B.2 local shared-snapshot rehearsal — synthetic only

`scripts/backup/shared-snapshot-runner.mjs` holds one read-only
`REPEATABLE READ` exported snapshot through both `pg_dump --snapshot`
invocations. It produces encrypted `application.dump.gpg` and
`migration-history.dump.gpg` in a unique output directory. A
`PENDING_ISOLATED_RESTORE` manifest appears only after both stages and the
exporter close successfully; it is deliberately **not** a declaration that a
real backup is recoverable. If the second archive fails, the first is renamed
`.incomplete`; the failed `.partial` is removed when possible (otherwise
reported for owner review), and no set manifest appears.

The network-isolated synthetic PostgreSQL **17.11** test inserted a second
menfess after snapshot export and a seventh synthetic migration-history row
between the two dumps. Both encrypted archives restored with the original
snapshot's **one** menfess and **six** migration rows. Source/restored row
digests, 15 application tables, 187 catalog objects, RLS, grants, and runtime
permission checks matched. GPG AES-256 encrypted-stream hashes and decrypted
stream hashes matched in both automated-passphrase and owner-operated Windows
Pinentry runs. An expired exported snapshot, failing `pg_dump`,
failing GPG, and an intentional second-archive failure all failed closed.
`node --test scripts/test/backup-stream-pipeline.test.mjs` separately checks
early consumer closure, timeouts, and quarantine of a zero-byte dump. All
five focused subprocess tests passed. The synthetic exercise writes no host
plaintext dump and never reads `.env.local`.

`scripts/backup/production-backup.mjs` was prepared in Phase 12B.2 and later
executed once with separate Phase 12B.3 authorization. Any future run requires
a fresh explicit command guard, the approved
project/database/owner role, pinned CA, certificate-authorized Node TLS for
the snapshot exporter, and libpq `verify-full` plus GSS encryption disabled
for the pinned PostgreSQL 17.11 dump client. The password is read from the
ignored local owner connection and passed to the isolated Docker child over
stdin, not the command line; GPG requires interactive Pinentry. It checks
the owner-only staging ACL, capacity, current migration history, and schema
before exporting. It never emits connection strings, passwords, passphrases,
raw subprocess stderr, snapshot IDs, or plaintext archive contents. Its
output remains outside Git. The Docker host-network/direct-host path and
interactive Pinentry must be rechecked during a separately authorized
Production preflight; the previous failed run's cause remains unknown.

**Do not rerun this command now.** A future backup requires fresh owner
authorization. The previously reviewed invocation was:

```powershell
node scripts/backup/production-backup.mjs --fresh-owner-approval-for-production-backup hqupjaaagwpafeuwyixe
```

The command creates an `INCOMPLETE` run directory and two encrypted archives;
the owner must enter and retain the GPG passphrase for **each** Pinentry
prompt. Do not interpret its pending-restore manifest as a PASS. Independently
verify encrypted hashes, decryptability, and isolated restore before
considering any Production backup recoverable. Do not reuse synthetic
passphrases. No Production connection or export occurred in Phase 12B.2.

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
The tested Phase 12B.2 procedure uses two archives imported from one held
exported snapshot. Schema migrations must still be frozen during both dumps;
Storage API bytes remain a separate consistency domain.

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

## Phase 12A local staging and final synthetic rehearsal

The dedicated owner-controlled staging directory is
`C:\Users\MyBook Z Series\AppData\Local\BaweanMenfess\Phase12A-Staging`,
outside the repository. NTFS ACL inheritance is disabled; only
`MYBOOKZSERIES\MyBook Z Series`, SYSTEM, and Administrators have explicit
FullControl. Child archives inherited only those identities. At inspection,
C: had **19.69 GiB free** and the machine had **15.75 GiB total / 3.28 GiB
available RAM**. Recheck capacity before a real export. The separately
reported Production database size (~12.3 MiB) is not a bound on Storage bytes
or future growth. Volume encryption remains unverified, so plaintext
Production archives must never be staged here.

The cached digest-pinned Docker image provided server and `pg_dump` **17.11**;
no image pull or hosted connection was needed. Native Windows PostgreSQL 17
clients remain unavailable. The first synthetic attempt could not launch
GPG agent with a long Windows `GNUPGHOME` path. Retrying with the same
restricted directory through its verified `C:\Users\MYBOOK~1\...` alias for
`TEMP`/`TMP` succeeded. Both archives and GPG temporary state stayed inside
the owner-only staging area. The successful application stream was 114,384
bytes, SHA-256 `740bf50b2605db076ec20868ff3cdeb2dd2bc2d958c7c92d9213073a2ab3b8cc`;
its 17,795-byte encrypted file independently hashed to
`dd1762482cedf991a0062f5931be4d3fb8572d58821d015f59338351536d93bf`.
The migration-history stream was 2,975 bytes, SHA-256
`046beb6758e93fcda057e2a0972faaeb7b3ef67691a78d0260e7b997d3141da5`;
its 1,622-byte encrypted file hashed to
`a39ad74ae0a05fcde1be6df7d0ae0122d1d5704291ec6b548aae782c72f3390c`.
Decryption and isolated restore matched 15 application tables, 187 catalog
objects, six *synthetic* Prisma-history rows, data digests, RLS, ownership,
and effective privileges. The synthetic Storage table was excluded and the
runtime role retained its restricted permissions. No plaintext `.dump` or
`.sql` file was found under the staging directory. The failed attempt's
partial encrypted file, both runs' GPG state, the two successful encrypted
archives, and the two stopped network-isolated test containers were removed
only after their exact identities and paths were checked. The restricted
staging directory remains **empty** for a later separately approved export.

This fixture includes the locally prepared generated-graphics migration but
not the song-request migration; neither is yet applied to Production. It
tests the backup tooling, not the exact current Production schema or data.

The ignored local `DIRECT_URL` identifies a project-scoped migration-owner
session-pooler endpoint, but has `sslmode=require` and no root-CA URL
parameter. **Never pass that URL directly to libpq backup tools.** Phase 12B
verified the direct endpoint `db.hqupjaaagwpafeuwyixe.supabase.co`, database
and role `postgres`, with `PGSSLMODE=verify-full`, `PGGSSENCMODE=disable`,
and the committed Supabase Root 2021 CA mounted read-only into the client.
The public CA certificate-DER SHA-256 is
`80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA`;
it contains no private key. `verify-full` enforces both CA-chain and hostname
verification. This was a read-only TLS preflight, not a successful backup.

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
   The earlier Phase 11B test used a `%TEMP%` directory that also admitted the
   sandbox identity. Phase 12A established and tested the separate owner-only
   staging location above. Its ACL and capacity are verified snapshots, not
   proof that sufficient space will remain at export time.
   The archive can contain private menfess text, session tokens, password
   hashes, and tracking digests; treat it as highly sensitive even though
   plaintext tracking credentials are not stored in the database.
   Re-measure them after read-only access is separately authorized. Reserve at
   least enough room for two archives, their encrypted package, a separate
   Storage export if needed, and an isolated restore; do not proceed merely
   because the current free-space figure sounds large. For Production, use
   the owner-only staging location above and a separately reviewed
   streaming-encryption procedure. Volume encryption remains **NOT
   VERIFIED** (`manage-bde -status C:` was denied previously). Do not place
   plaintext Production dumps there. No Production destination or offsite
   upload is approved by this document.
3. The Git installation includes GnuPG 2.4.7, and synthetic AES-256
   encryption/decryption passed. Its binary is not individually Authenticode
   signed; verify installer provenance and owner-controlled pinentry before
   using it for real data. `pinentry-w32.exe` is installed; owner-entered
   passphrase prompts passed in the Phase 12B.1 synthetic test. Use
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

## Production export preparation — separate authorization required

The earlier copy-paste shell template was removed because it targeted the
session pooler, used independent snapshots, and did not preserve per-process
diagnostics. It is **not** a safe retry recipe. The reviewed exact-target
runner was rehearsed synthetically before its one authorized Production use;
any future run still requires separate approval and re-verification. It pins
`db.hqupjaaagwpafeuwyixe.supabase.co`, database/role `postgres`, the approved
CA and `PGSSLMODE=verify-full` with `PGGSSENCMODE=disable`; reject any
unexpected host, role, database, TLS result, migration state, or staging ACL.
The migration-owner password must never be a process argument, log line, or
repository file. Do not use transaction pooling for the exported snapshot.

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

The reviewed runner holds one exported read-only snapshot while both
`pg_dump --snapshot` invocations run, encrypt each binary stream directly
with owner-entered GPG Pinentry, and use the checked pipeline helper's
per-stage diagnostics and `.partial` publication rule. Do not pass a
credential-bearing URL to a child-process argument or use a plaintext dump
as fallback. Never treat an archive as complete merely because a file exists.

After both pipelines succeed, independently hash the `.gpg` files, stream
decrypt each into an offline `pg_restore --list`, and restore **copies** into
an isolated PostgreSQL 17 database prepared with the needed non-secret role
attributes. Compare the privately recorded source row counts, Prisma history,
schema/function/trigger/RLS/grant inventory, and critical runtime permission
checks. A canceled pinentry, failed TLS/hostname validation, failed restore,
or inventory mismatch is a **stop condition** before migration. Confirm that
the staging area contains only encrypted archives and GPG state; do not
publish the integrity manifest if it contains private object names. This
database procedure does not capture private Storage object bytes.

The synthetic rehearsal and later authorized Production run both used two
binary streams from one shared snapshot:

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
the archive recoverable. Never upload plaintext dumps. Phase 12B.1 verified
owner-operated GPG Pinentry with synthetic archives. The Production direct
libpq TLS handshake passed in Phase 12B, and restoration of a real encrypted
backup was later verified by isolated PostgreSQL 17.11 restore in Phase 12B.3.
The Phase 12C inspection rechecked encrypted checksums and the staging ACL;
neither replaces an independent Storage-object recovery procedure.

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

**Current approval boundary (25 November 2026):** Revised Approval Gate B
authorized and applied exactly the generated-graphics and song-request
migrations through the verified Session Pooler connection. The refreshed
encrypted backup remains the pre-migration recovery point. It is a single
local copy, and Supabase Storage object bytes remain outside that database
backup. Gate C (Git push/deployment) has not been approved.

Approval Gate A separately authorized the
Phase 12B.3 Production database backup and isolated restore; the owner later
authorized one Phase 12C refresh attempt. Both scoped authorizations are spent.
The earlier Phase 11B synthetic-only boundary has been superseded for these
archive sets. Any further Production backup,
Storage export, further Production migration, push, deployment, or Production restore
requires its own explicit authorization. The real application-database restore
PASS does not certify complete Supabase Storage recovery or provide an
independently located backup copy. Phase 12C originally stopped before Gate B;
the subsequent Gate B authorization and execution are documented above.

References: [PostgreSQL 17 pg_dump](https://www.postgresql.org/docs/17/app-pgdump.html),
[pg_restore](https://www.postgresql.org/docs/17/app-pgrestore.html),
[PostgreSQL 17 libpq SSL/hostname verification](https://www.postgresql.org/docs/17/libpq-ssl.html),
[PostgreSQL 17 GSS-vs-SSL selection](https://www.postgresql.org/docs/17/libpq-connect.html),
[Supabase database backup limitations](https://supabase.com/docs/guides/platform/backups),
[Supabase Storage download](https://supabase.com/docs/reference/javascript/file-buckets-download),
[Supabase Storage upload](https://supabase.com/docs/reference/javascript/file-buckets-upload),
[Supabase Storage object export options](https://supabase.com/docs/guides/storage/management/download-objects),
[Supabase CLI v3 target change](https://supabase.com/changelog/supabase-cli-v3).
