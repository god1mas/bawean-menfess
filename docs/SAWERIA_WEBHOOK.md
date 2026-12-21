# Saweria webhook foundation (Phase 04)

- Endpoint: POST /api/webhooks/saweria. Disabled unless SAWERIA_WEBHOOK_ENABLED=true.
- Signature protocol: https://saweria.co/docs/webhook
- HMAC verifies the five provider-defined concatenated fields. It does not
  authenticate arbitrary message or provider timestamps. Provider framing is
  not a length-prefixed signature; never treat it as an independent identity
  or consent proof. Validate actual production format before enabling.
- Current parser accepts a YYYY.MM callback version and a UUID-shaped ID,
  based on historical callback examples, not a guaranteed provider contract.
  Unexpected payloads fail closed. Verify a real authorized callback later.
- Emails are normalized and HMAC-pseudonymized with a dedicated server key.
  Missing email does not group multiple donors into one identity. Conventional
  email strings in name/message are redacted. Free text may still contain
  personal data and must remain private and be rendered as plain text.
- Keep the identity key stable; rotation requires a separate migration plan.
  No raw callback, raw donor email, signature, secret, or hash is returned.
- Amount is gross IDR as received. Server receipt time is stored because
  created_at is not signed. Duplicate callback IDs are idempotent; conflicting
  immutable data is rejected. The first accepted message is retained.
- Successful insertion and minimal event metadata are committed atomically.
  Invalid requests do not create database audit rows (avoids log flooding).
- All new donations are PENDING; no public leaderboard or admin projection
  is exposed in this phase. No email-only consent, automatic PUBLIC state,
  or retroactive consent. Future consent must bind a single actual payment;
  opt-out must remain private; legacy donations are separate pseudonyms.
- Before rollout: implement verified transaction-scoped consent, public
  leaderboard/admin projections, privacy notice, rate/retention controls,
  provider compatibility smoke test, and confirm migration/deployment plan.
- Do not put any genuine secret in Git or turn the flag on in production
  based only on local tests.
