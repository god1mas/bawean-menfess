# Dependency security audit — 2026-11-23

Scope: local release branch at `fe2a0d5`, npm lockfile, and disposable test resources only. No production access or release action occurred. Initial `npm audit --json`: **12 findings** (3 high, 9 moderate). Initial `npm audit --omit=dev --json`: **3 high**. After the changes below, both commands report **0 findings**. npm reports package records, not 12 independent exploitable defects: the three high records trace to one Effect advisory, and the nine moderate records trace to one minimatch advisory.

| Initial package | Severity | Affected range reported by npm | Initial installed → resolved | Dependency path / installation scope | Status |
| --- | --- | --- | --- | --- | --- |
| `effect` | HIGH | `<=3.22.0` | `3.20.0` → `3.22.1` | `@prisma/client`/Better Auth optional Prisma peer → `prisma` → `@prisma/config` → `effect`; present in the omit-dev tree | FIXED |
| `@prisma/config` | HIGH | `>=6.13.0-dev.1` (metavulnerability) | `7.10.1` → `7.10.1` | `prisma` → `@prisma/config`; present in the omit-dev tree | FIXED via patched Effect override |
| `prisma` | HIGH | `>=6.13.0-dev.1` (metavulnerability) | `7.10.1` → `7.10.1` | Direct dev dependency; also optional peer of `@prisma/client` and Better Auth, so npm includes it in the omit-dev tree | FIXED via patched Effect override |
| `minimatch` | MODERATE | `7.0.0–11.0.0` | `10.2.6` → `11.0.9` / `3.1.5` | ESLint and `typescript-eslint` chain; dev/build tooling only | FIXED |
| `eslint` | MODERATE | `10.0.0-alpha.0–10.14.0` (metavulnerability) | `10.13.0` → `9.39.5` | Direct dev dependency → vulnerable minimatch; dev/build tooling only | FIXED |
| `@eslint/config-array` | MODERATE | `0.23.0–0.23.5` (metavulnerability) | `0.23.5` → `0.21.2` | ESLint → config-array → minimatch; dev/build tooling only | FIXED |
| `typescript-eslint` | MODERATE | `<=8.72.2` (metavulnerability) | `8.72.0` → `8.73.0` | `eslint-config-next` → typescript-eslint → minimatch; dev/build tooling only | FIXED |
| `@typescript-eslint/eslint-plugin` | MODERATE | `6.16.0–8.72.2` (metavulnerability) | `8.72.0` → `8.73.0` | `eslint-config-next` → typescript-eslint → eslint-plugin; dev/build tooling only | FIXED |
| `@typescript-eslint/parser` | MODERATE | `6.16.0–8.72.2` (metavulnerability) | `8.72.0` → `8.73.0` | `eslint-config-next` → typescript-eslint → parser; dev/build tooling only | FIXED |
| `@typescript-eslint/type-utils` | MODERATE | `6.16.0–8.72.2` (metavulnerability) | `8.72.0` → `8.73.0` | typescript-eslint → eslint-plugin → type-utils; dev/build tooling only | FIXED |
| `@typescript-eslint/typescript-estree` | MODERATE | `6.16.0–8.72.2` (metavulnerability) | `8.72.0` → `8.73.0` | typescript-eslint/parser/utils → typescript-estree → minimatch; dev/build tooling only | FIXED |
| `@typescript-eslint/utils` | MODERATE | `6.16.0–8.72.2` (metavulnerability) | `8.72.0` → `8.73.0` | typescript-eslint → utils → typescript-estree; dev/build tooling only | FIXED |

Advisories: [Effect GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw) (untrusted input decoded by `Schema.TemplateLiteral` can cause ReDoS; patched in 3.22.1) and [minimatch GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) (attacker-controlled glob pattern amplification; patched in 11.0.1). The app does not import Effect or its template-literal schema from `src/`, `scripts/`, or `tests/`; the observed Effect path is Prisma configuration tooling. However, npm's production dependency tree includes that tooling through optional Prisma peers, so absence from a request path is not asserted as proof of absence from an installed production artifact. The patch eliminates the known vulnerable version in both scopes.

## Remediation choice and residual risk

- Prisma and `@prisma/client` remain aligned at `7.10.1`. `@prisma/config@7.10.1` pins vulnerable `effect@3.20.0`; the narrowly scoped npm override replaces **only** its Effect dependency with patched `3.22.1`. npm's suggested forced downgrade to Prisma 6.12.0 would be a major, incompatible migration and was not used. Prisma validation, generation, PostgreSQL tests, and build passed with the override. This is not an upstream Prisma compatibility guarantee; monitor its next compatible release and remove the override once Prisma itself pins a patched Effect.
- `typescript-eslint` updates within major 8 to `8.73.0`, pulling minimatch 11.0.9. ESLint moves to patched, peer-compatible `9.39.5`; the existing Next lint plugins do not accept ESLint 10, and `npm ls` previously flagged the 10.13.0 peer tree invalid. npm warns that ESLint 9 is no longer supported. This is a maintenance risk, not an open advisory in this audit. Reassess when the Next lint plugin set supports ESLint 10; do not use `--force` to silence peers.
- These findings are denial-of-service advisories, not demonstrated credential disclosure. Keep untrusted PR linting isolated without production secrets, and do not feed untrusted templates/globs to affected tooling. Re-run both audit scopes before release because advisory data changes.
- The older conditional acceptance in `SECURITY_RISK_ACCEPTANCE.md` concerns a different historical advisory and is not used to waive any of these twelve findings.

## Local verification

`npm ci`, `npm audit --json`, `npm audit --omit=dev --json`, `prisma validate`, `prisma generate`, TypeScript, ESLint, 135 unit tests, 60 disposable PostgreSQL 17 integration tests, 12 Playwright tests, and Next production build passed. The production build used dummy localhost URLs and did not connect to Supabase. No application code, Prisma migration, production system, or Phase 11B backup script was changed by this remediation.
