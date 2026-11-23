# Optional song request and Saweria support

The sender may provide `Request Lagu (Opsional)` as plain text (maximum 150
characters). The client and server trim surrounding whitespace; blank or
omitted input becomes `NULL`. Older menfess remain valid. This is a manual
Instagram song suggestion only: no Spotify, audio download, PNG audio, payment
API, or donation record is involved. The song appears only in the authenticated
administrator moderation queue/detail. Public tracking responses do not reveal
it. React renders the value as text, never as HTML.

After the form passes client validation, a dismissible native dialog offers
`GASSS 🔥` or `Lain Kali ya min`. Both choices use the same idempotent menfess
submission. The first also attempts to open
`https://saweria.co/baweanmenfess` in a separate tab; failure to open the
external site never prevents the original submission. Closing the dialog does
not submit or erase the form. No donation affects moderation or priority.

## Database and release gate

`20261123130000_add_song_request` is an additive, unapplied Prisma migration.
It adds one nullable `VARCHAR(150)` column to `app_private.menfess`, then
grants only column-level INSERT to `bawean_app`. PostgreSQL enforces the
150-character column limit; the API handles whitespace normalization.
Existing rows remain `NULL`; no existing migration has been edited. Runtime
SELECT permission already covers the column. Apply the migration only after a
separate production review and approval, **before** deploying application code
that reads or writes the new column. Do not use `db push` or reset.
Prisma Migrate Deploy will also encounter any earlier pending photo or
generated-graphics migrations; review their production prerequisites and
checksums separately before authorizing a deployment of this migration.

Verify on an isolated PostgreSQL 17 database before release: old rows read as
`NULL`, new text-only and photo submissions persist the normalized song, replay
with a changed song conflicts, and runtime grants do not expand to UPDATE or
DDL. Production migration, deployment, and push are outside this change.
