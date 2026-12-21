# Saweria leaderboard V1.2.0

## Scope and privacy

Public rankings show gross IDR totals by donor identity, top three, top ten, community totals, and five recent **public** donations. Month boundaries are Asia/Jakarta (WIB). Ties use the time the donor first reached the final accumulated total, then an internal stable donor ID; neither ID is returned publicly. Legacy-import donor IDs are distinct from webhook donor IDs and always display as **Hamba Allah**. `PENDING`, `PRIVATE`, and hidden donations/donors are excluded. Email, HMAC identity, private donor message, Saweria transaction ID, and consent code are never returned by the leaderboard API.

## Consent and manual review

An opted-in donor enters the email they intend to use at Saweria, receives one cryptographically random code, copies it, and places it in the Saweria message before opening Saweria. The code is returned once to the browser; only its HMAC digest and a separate email-identity HMAC are stored. The code expires after two hours and can be consumed once. The donor may instead choose a private donation without any code. Donation does not require payment verification in this application.

All new authenticated webhooks create `PENDING` donations. Saweria's documented signature does **not** cover `message`; a webhook message alone is never proof of consent. An administrator must compare both transaction ID and code in the official Saweria dashboard, check the manual attestation box, and submit the decision in `/admin/donasi`. Publication requires the code digest, matching donor identity digest, expiry, one-time consumption, and an atomic donation update plus append-only audit record. The consent code is stripped from private stored webhook text. The admin page does not expose donor email, identity digest, or private message. The manual dashboard comparison itself is an operational control, not independently provable by the application; administrators must not approve without actually checking it.

## Deployment prerequisites

- Apply the **new additive** `20261221150000_add_donation_publication_audit` migration only after a separate production migration approval. It creates an RLS-protected append-only audit table, enforces verified consent for `PUBLIC`, and adds a dedicated `donation-consent` database rate-limit scope. Do not change older migration checksums.
- Set independent `DONOR_IDENTITY_SECRET` and `DONOR_CONSENT_SECRET` (at least 32 bytes each), plus the existing server-only `RATE_LIMIT_IDENTIFIER_HMAC_KEY_V1`; never use `NEXT_PUBLIC_` for these. The consent endpoint currently uses the common donation secret loader, so `SAWERIA_STREAMING_KEY` must also be present. Do not enable the webhook until the provider endpoint and operational review procedure are approved.
- Verify the restricted runtime role has only the migration-defined table/function grants. Run private PostgreSQL integration tests before deployment. Production is untouched by local tests.
- The Phase 05 feature branch is explicitly excluded from automatic Vercel deployments in `vercel.json`; Git push is not an application deployment. Recheck the remote project configuration before any eventual Production release.
- Donation names and nominal amounts are voluntarily public only after review. A donor can opt out; opt-out remains private. A separate operational hiding mechanism exists for later privacy requests.
- Expired, unused consent digests remain database records until a separately approved owner-only maintenance policy removes them. The two-hour expiry prevents use, not physical retention; monitor their count and do not advertise automatic deletion.
