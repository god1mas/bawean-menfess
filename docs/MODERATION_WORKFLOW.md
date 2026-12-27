# Moderation workflow

## Dashboard

The authenticated `/admin` dashboard provides submission totals, pending and
rejected counts, combined approved/published totals, recent audit activity, and
a paginated moderation queue. Administrators can filter by status,
search submitted text, and sort by submission date. Detail view includes the
full message, optional song request, submission date, current version/status, and append-only
moderation history. Tracking credentials are intentionally irrecoverable and
are never displayed to moderators.

## Allowed lifecycle

The existing D1 database model is authoritative:

| Current status | Action | Result |
| --- | --- | --- |
| `PENDING` | Approve | `APPROVED` |
| `PENDING` | Reject with a reason | `REJECTED` |
| `APPROVED` | Mark published | `PUBLISHED` |

Other transitions are rejected. Unpublishing is not supported by the existing
schema and no moderation action for it is exposed. Publishing is an
administrator-recorded status change; it does not post to Instagram or any
other external service.

## Mutation guarantees

Every request is authorized from a fresh Better Auth session and a
server-side role lookup. The actor ID always comes from that verified session,
not the request body. Mutation requests must have the configured same Origin,
use a bounded strict JSON schema, and include the version displayed to the
administrator.

The server performs the status/version update and audit insert in one
transaction. The update predicates on the current status and expected version;
the database also enforces valid transitions and audit consistency. A stale
version or a concurrent decision produces a conflict and no duplicate audit
entry. Rejection requires a nonblank reason recorded in the append-only
moderation log.

The public tracking API continues to reveal status only. It never returns
moderation notes, administrator identity, private message details, or database
identifiers.

## V1.2.4 bulk moderation

The Pending view offers **Tandai Semua Disetujui** and the Approved view offers
**Tandai Semua Dipublikasikan**. Counts cover the full source status, ignoring
search and pagination. Clicking requests a server preview; it does not mutate
submissions. The native modal dialog traps focus, supports Escape/cancel before
execution, and explains that targets include other pages and search results.
Publishing only records publication already completed manually on Instagram.
No external publication is performed and no publication reference is invented.

`POST /api/admin/moderation/bulk` accepts strict JSON with either
`{phase:"preview", action:"APPROVE"|"PUBLISH"}` or
`{phase:"execute", token:"..."}`. A preview contains the exact sorted IDs and
versions, action, admin ID, nonce, and two-minute expiry signed with a
domain-separated HMAC using the existing server-only Better Auth secret.
Do not log or persist preview tokens in browser storage. Authentication and
fresh admin authorization are checked on every request, with existing origin
validation, no-store headers, bounded JSON, and a PostgreSQL counter using a
separate admin identity under the existing tracking rate policy.
This policy allows 30 preview/execute requests per admin per 10-minute fixed
window; it is shared across replicas, with no shared counter with visitors.

Execution locks the snapshot rows in ID order and validates every status and
version. New arrivals are excluded. Any changed/missing target cancels the
whole transaction. Individual moderation logic writes each transition and its
audit within the same outer transaction, including photo DELETE_PENDING state
and existing generated-PNG trigger effects. No Storage network call runs inside
the transaction. After publication, one bounded photo reconciliation is queued;
the existing reconciler handles remaining durable backlog and retries.

Audit idempotency UUIDs derive from the signed nonce and target ID. A transaction
advisory lock serializes identical requests across replicas; an in-flight
duplicate receives a conflict, and a committed identical token returns the
original count without changing timestamps or inserting duplicate logs. A
different overlapping snapshot becomes stale. Tokens expire even for replay:
after expiry, inspect the refreshed queue instead of assuming an error means
the original request did not commit. No automatic request retries occur.

To bound memory, lock duration and request size, previews fail closed above
1,000 targets; they never silently select the first 1,000. Such queues require
individual moderation or a separately designed durable job workflow. Transaction
timeout is 60 seconds; timeout rolls back all work. The route allows 90 seconds.
Latency for a large queue remains dependent on network and database load.

The UI shows success only after commit, resets pagination, clears detail cache,
and reloads totals, recent activity and queue. A reload failure is distinguished
from mutation failure. Save/Bulk Delete generated-PNG gates remain unchanged.
No schema, grants, environment changes, or migration are required for V1.2.4.

### Verified local regression

- Unit: 201/201; PostgreSQL 17: 112/112; Playwright: 22/22.
- Prisma validation/generation, TypeScript, ESLint and production build passed
  using local configuration. Build database endpoints are synthetic loopback
  endpoints; production writes are not part of verification.
- Browser coverage checks 320, 375, 390, 768, 1024 and 1440 px, cancel/Escape,
  focus, double-click, loading/error/success feedback and statistics refresh.
  Screenshots are generated at 390 and 1440 px under ignored `test-results/`.
- A separate dependent Playwright project performs actual approve and publish
  through the HTTP route and checks versions and audit records for 25 synthetic
  submissions. It runs after other browser tests so global actions do not
  interfere with their fixtures.
- Bulk integration fixtures use `bawean_bulk_test`, separate from retention
  regression fixtures. An active photo-cleanup guard rejects the entire action;
  photo queuing, stale targets, replay, concurrent requests, rollback and expiry
  after row-lock waiting are covered without weakening database guards.
- A filter interaction during post-commit refresh was fixed by disabling queue
  controls until refresh completes. The individual optimistic workflow remains
  covered by existing regression tests.
- The 1,000-target cap is tested as a fail-closed condition. Completion time for
  1,000 targets on hosted Production has not been measured or guaranteed.
- Production smoke checks are read-only; bulk writes are deliberately not
  exercised against real user data.
