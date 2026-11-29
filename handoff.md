# Development Handoff

Last updated: 2026-11-27, session 3 (Phase 4: backend foundation). Session 2: owner decisions, dependency verification, Phase 3 foundation, three repositories (`reports/sessions/2026-11-27-session-02-foundation.html`). Session 1: discovery and planning.

## Goal
Phase 4, the backend foundation (roadmap 4.1–4.8): migrations with least-privilege grants, append-only audit log, route registry with guards, validation and response filtering, origin check and rate limit, permission registry, audit service, OpenAPI with generated web-app types, worker and email, privilege tests.

## Current State
- **Phase 4 done**, except what was moved on purpose (see Known Issues). No product features yet; S1 (identity and access) is next.
- Database (dev, test, e2e migrated): `audit_logs` (append-only for every role), pg-boss schema; `mrn_app` has DML only.
- API: every route goes through `src/http/api.ts` (access class → guard; Zod params/query/body; response schema filters fields; OpenAPI). The health routes use it. Every request is a guest until S1 adds sessions.
- Worker: `npm run worker`, email queue to SMTP (Mailpit locally).
- Web apps: API types generated from the OpenAPI document (`npm run api:types`) and used by the health check.
- **Not committed yet.** All Phase 4 work is uncommitted in the three repositories (owner to approve).

## Active Files
- backend: `src/http/api.ts`, `src/middleware/security.ts`, `src/common/authz/{permissions,identity}.ts`, `src/common/audit/{audit,audit.table}.ts`, `src/common/mail.ts`, `src/jobs/{queue,email}.ts`, `src/worker.ts`, `src/routes.ts`, `src/openapi.ts`, `src/modules/docs/openapi.ts`, `src/modules/health/health.routes.ts`, `src/database/{client,schema,migrate}.ts`, `src/config/env.ts`, `src/types/express.d.ts`, `drizzle.config.ts`, `database/migrations/0000–0003`, `openapi.json`, `tests/{global-setup,helpers,foundation,route-registry,security,database,jobs,openapi}.test.ts`, `.env*.example`, CI, README
- frontend, admin: `src/lib/api/schema.d.ts` (generated), `src/features/system/api.ts`, `package.json` (`api:types`), CI
- docs: roadmap (Phase 4), inventory (H7, G15, X1, X2, X3, X11, X12, SA-10), TD-24 (Phase 4 installs, pg-boss privileges, zod-openapi chosen)

## Changes Made
- Route registry: classification enforced at startup (staff routes under `/api/v1/admin/` with a registry permission; nothing else there; API routes under `/api/v1/`; no duplicates).
- Guards: `rider` (401 unless rider), `rider-write` (403 `email_unconfirmed` / `account_suspended`), `staff` (401 unless staff, 403 without the permission, admin holds all).
- Origin check refuses state-changing requests from foreign origins (CSRF layer 1); `/api` rate limit (in-memory, `shortcut:` noted) with a JSON 429.
- Env: `IP_HMAC_SECRET`, `RATE_LIMIT_PER_MINUTE`, `SMTP_*`, `MAIL_FROM` (validated at startup).

## Database Changes
- `0000_default_privileges`: default DML grants on tables and sequences for `mrn_app`; EXECUTE on functions revoked from PUBLIC.
- `0001_audit_logs`: table with CHECKs (actor type, actor id unless system, dotted action) and two indexes.
- `0002_audit_append_only`: REVOKE UPDATE/DELETE/TRUNCATE from `mrn_app`; triggers refuse UPDATE/DELETE (row) and TRUNCATE (statement) for every role.
- `0003_pgboss`: pg-boss 12.40.0 schema (13 tables) installed by the owner; USAGE + DML + sequences + EXECUTE for `mrn_app`.
- Applied to `myridenepal_dev`, `_test` (by the test setup) and `_e2e`.

## Tests
All run on 2026-11-27:
- backend `npm run check`: lint, typecheck, format, **38 tests passed** (6 files), build, production audit 0.
- frontend and admin `npm run check`: ok, 3 tests each, production audit 0.
- E2E against `npm run start:e2e` (production mode): frontend 9 passed, admin 9 passed (chromium, firefox, mobile). The production API refuses `/api/docs` (404).
- Generated API types are byte-identical when regenerated from the committed `openapi.json` (the CI drift step).
- Worker process started and shut down cleanly against the dev database.

## Failed Attempts
- First test run: the audit insert failed with `column "occurredAt" does not exist`. The runtime Drizzle client lacked `casing: 'snake_case'` (the migrations had it). Fixed at the single constructor `orm()` in `src/database/client.ts`; every Drizzle handle now comes from it.
- `queue.stop({ wait })` is not a pg-boss 12 option (type error); replaced.
- My first local type-drift check compared against an untracked file and proved nothing; redone with hashes before and after regeneration (identical).

## Known Issues
- **Moved out of Phase 4 on purpose:** session middleware and the session-bound CSRF token (need the account tables, S1); provinces/districts reference data (S4, from an official source); pagination helper (first list endpoint, S1); PostGIS (Q-15).
- Rate limit counters are per process (TD-19 `shortcut:`).
- Unchanged from session 2: WebKit system libraries (owner `sudo`); `BACKEND_REPO_TOKEN` needed if Road-trip-web is private; GitHub CI not observed (no `gh`).

## Next Steps
1. **Owner:** the local `develop` branches were rewritten to remove the `Co-Authored-By: Claude` trailer (backend 9547c62 → f96a0f1, frontend d461b93 → 9128ed1, admin 8a8c7f5 → 0238dd8; same files, authors and dates). GitHub still has the old commits until **the owner** force-pushes (Claude never pushes; command in the session reply). Approve committing the Phase 4 work locally.
2. **Owner:** answer Q-17 (languages) and Q-27 (password and session policy) before S1.
3. S1 Identity and access: `users`, `staff_accounts`, sessions (rider and staff tables, cookies, idle/absolute expiry), CSRF token, sign-up with email confirmation (worker), sign-in, reset, staff invitations, roles and permissions, audit, rate limits per route, the first admin console command; frontend and admin screens. Verify `@node-rs/argon2` at install (TD-24).

## Important Decisions
- Owner rule (2026-11-27): Claude never pushes and never adds Claude attribution to commits.
- TD-12: `zod-openapi` chosen; `/api/docs/openapi.json` outside production only; `openapi.json` committed with a drift test.
- Every Drizzle handle comes from `orm()` (snake_case casing).
- pg-boss runs without any schema rights (migration-installed, `reindex: false`, non-partitioned queues).
- The registry is the only way to add a route; the API's response schema decides what leaves the server.


## Earlier sessions (summary)

See `reports/sessions/` for sessions 1 and 2. The repository layout section below still applies.

## Repositories (2026-11-27, owner direction)
Three separate git repositories, connected only through the HTTP API, checked out side by side in `/var/www/html/Road-trip-node/`:

| Folder | Remote | `develop` | Notes |
|---|---|---|---|
| `backend/` | git@github.com:sanjoprajol12/Road-trip-web.git | 44f3495 | also holds docs, handoff, reports, CLAUDE.md |
| `frontend/` | git@github.com:sanjoprajol12/Road-trip-front.git | d461b93 | new repository |
| `admin/` | git@github.com:sanjoprajol12/Road-trip-admin.git | 8a8c7f5 | |

- `develop` in Road-trip-web and Road-trip-admin was **replaced** (owner choice). Before that, the old heads were pushed to `laravel-develop-2026-11-27` (web c84ae88, admin 4fcd155), and `push --force-with-lease` was pinned to those commits. `main` is untouched in both (web 8f2638b, admin f4a5bf0). The local clones in `/var/www/html/Road-trip` are unchanged; the old admin clone still has 2 uncommitted changes that exist only there.
- Each repository's CI is `.github/workflows/ci.yml`. The web apps' CI checks out Road-trip-web to start an API for browser tests. **If Road-trip-web is private**, add a `BACKEND_REPO_TOKEN` secret (fine-grained, read-only contents) to Road-trip-front and Road-trip-admin. CI has not been observed running yet (no `gh` CLI here).
- The root folder is no longer a repository; it only has a pointer `CLAUDE.md`.
