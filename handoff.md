# Development Handoff

Last updated: 2026-11-29, session 4 (Phase 4 verification; S1 backend: accounts and sign-in). Report: `reports/sessions/2026-11-29-session-04-accounts-and-sign-in.html`.

## Goal
Verify the owner's Phase 4 commit, apply Q-17 (languages) and Q-27 (password and session policy), explain the repository-layout discrepancy (no git changes until it is resolved), and build S1's authentication lifecycle with tests, including negative and abuse cases.

## Current State
- **Phase 4 is committed and pushed by the owner** (2026-11-29, message "fixed"): backend bf09f0d, frontend 95a9217, admin 2e24dc3, each equal to `origin/develop` after a read-only `git fetch`. Secret scan, ignore rules and every check passed on that state. **One defect found in it:** the web apps' `.gitignore` line `api/` also ignored `src/lib/api/`, so `client.ts` and `schema.d.ts` were never committed; a clean clone of either web app does not type-check (proved on a fresh clone of frontend; admin: 6 errors). Fixed locally (`/api/`), **not committed**.
- **No Phase 4 commit was created by Claude**: nothing was left uncommitted to commit.
- **S1 backend built and tested, not committed** (the owner authorised only the Phase 4 commit): rider registration, sign-in, email confirmation, password recovery and change, sessions (30 min / 30 days), staff sign-in with required TOTP MFA and recovery codes (15 min / 8 h), CSRF token, session rotation and revocation, invitations, role assignment with grant rules and last-admin lock, rider and staff suspension, audit viewer, rider and staff console command. Policy: `docs/security/ACCOUNT_AND_SESSION_POLICY.md`.
- **Not built yet in S1:** frontend and admin screens (and their Q-17 message catalogues), role create/edit (P2), public rider profile, rider-link, admin overview, rider MFA (optional), admin rider deactivate and rider password reset.
- **Repository layout is in question (Q-29):** the owner recalls one parent repository; the code is in three. See Important Decisions. No remotes, repositories or pushes were changed.

## Active Files
- backend: `src/modules/auth/{auth.tables,crypto,password,sessions,limits,messages,support,rider.routes,staff-auth.routes}.ts`, `src/modules/admin/{accounts.routes,accounts.service,console}.ts`, `src/cli/staff.ts`, `src/context.ts`, `src/http/api.ts`, `src/app.ts`, `src/server.ts`, `src/config/env.ts`, `src/common/authz/identity.ts`, `src/types/express.d.ts`, migrations `0004_identity`, `0005_built_in_roles`, `openapi.json`, `tests/{auth-helpers,auth-units,auth-rider,auth-staff}.test.ts` (+ updated foundation, route-registry, helpers), `.env*.example`, CI, README
- frontend, admin: `.gitignore` (`/api/`), `src/lib/api/{client.ts,schema.d.ts}` (now tracked-able, regenerated), CI (`MFA_ENCRYPTION_KEY`)
- docs: `security/ACCOUNT_AND_SESSION_POLICY.md` (new), SECURITY_ARCHITECTURE §2, TECHNICAL_DECISIONS TD-24 (argon2 install), TD-25 (new), RISKS (Q-17, Q-27, Q-03 decided; Q-29 new), DATABASE_DESIGN §3.1 note, API_DESIGN §2 and S1 maps, roadmap S1 status, inventory (32 S1 rows filled)

## Changes Made
- Registry: new access class `staff-account` (own sign-in, before MFA, only under `/api/v1/admin/auth/`); `staff` now needs MFA done; `recentPassword` (403 `password_confirmation_required`) and `before` (per-route limits) on routes; OpenAPI parameters fix for routes with only path params.
- Sessions: hashed tokens, audience by path, idle sliding (max once a minute), absolute cap, status checked per request, `Cache-Control: no-store`, `SameSite=Strict`, CSRF token = HMAC of the session token (TD-25).
- Env: `MFA_ENCRYPTION_KEY` (required), `BREACHED_PASSWORD_CHECK` (default false; true in `.env.example` and the local `.env`/`.env.e2e`). Production refuses non-HTTPS web app URLs except localhost.
- Dependency: `@node-rs/argon2` 2.2.2 (verified, TD-24). TOTP and AES-GCM use `node:crypto`.
- `npm run openapi` now runs Prettier on its output; `npm run staff` added.

## Database Changes
- `0004_identity`: `users`, `rider_sessions`, `rider_tokens`, `login_events`, `staff_accounts`, `staff_sessions`, `staff_tokens`, `staff_recovery_codes`, `roles`, `role_permissions`, `staff_account_roles`, `staff_invitations` (one open per email), `staff_invitation_roles`; CHECKs on email case, lengths, status, purpose, outcome.
- `0005_built_in_roles`: `admin`, `moderator` (14 permissions, SECURITY_ARCHITECTURE §3.4).
- Applied to `myridenepal_dev`, `_e2e` and (by the test setup) `_test`. The staff test file clears staff rows in `myridenepal_test` at the start of each run.

## Tests
All run on 2026-11-29:
- backend `npm run check`: lint, typecheck, format, **111 tests passed** (9 files; 3 consecutive full runs green), build, production audit 0.
- frontend and admin `npm run check`: ok, 3 tests each, production audit 0.
- E2E against `npm run start:e2e` (production mode, now with the queue client): frontend 9, admin 9 passed on chromium, firefox and mobile. **WebKit not run**: the browser fails to launch (system libraries; owner `sudo`).
- Clean clones of the pushed commits: backend type-checks; frontend and admin do not (the `.gitignore` defect above).
- Console command against the test database: create, refusals with readable messages (short password, unknown role), reset-mfa.
- **Not verified:** GitHub CI (no `gh` here; never observed), WebKit, the live Pwned Passwords service (only tested with a fake fetch), email delivery of the new emails through the worker to Mailpit (the queue path itself was tested in session 3).

## Failed Attempts
- First full test run after wiring: every app-building test failed with `reading '_zod'`. A route with path parameters and no query passed `query: undefined` to zod-openapi; the registry now includes only the defined parts.
- `Algorithm.Argon2id` cannot be imported under `verbatimModuleSyntax` (ambient const enum); the numeric value 2 is used with a comment, and the test checks the `$argon2id$` prefix.
- `npm run api:types` without a running API silently kept the old types; regenerated with `OPENAPI_SOURCE=../backend/openapi.json` (as CI does with `api/openapi.json`).
- One staff test expected 401 for `POST /admin/staff`; that route does not exist, so 404 is right. The test was wrong, not the code.

## Known Issues
- **Uncommitted in all three repositories:** the S1 backend, the docs, the web apps' `.gitignore` fix and the files it now exposes (`src/lib/api/`), the CI env additions. Commit needs the owner's go-ahead; push waits for Q-29.
- **Trust on first use for staff MFA:** someone holding a never-enrolled staff member's password could enrol their own authenticator. Mitigation: enrol right after accepting the invitation or after the console command; the audit log records the enrolment.
- Registering with an existing email sends a reset link, which voids that person's earlier reset link; limited to 5 sign-ups per hour per IP.
- Rate limits and counters are per process (TD-19 `shortcut:`). Expired sessions are deleted only when presented (no clean-up job yet).
- `admin` repository: commit 8a8c7f5 on GitHub still has the `Co-Authored-By: Claude` trailer (the rewritten 0238dd8 was not pushed; 2e24dc3 was built on 8a8c7f5). Rewriting it now would change 2e24dc3 too and need a force-push: owner's decision.
- Unchanged: WebKit system libraries; `BACKEND_REPO_TOKEN` if Road-trip-web is private; GitHub CI never observed.

## Next Steps
1. **Owner:** decide Q-29 (three repositories or one parent repository). Until then, no pushes, remotes or new repositories.
2. **Owner:** approve committing S1 (backend) and the `.gitignore` fix (frontend, admin), three separate commits. The web apps' pushed `develop` does not build until that fix is committed and pushed.
3. **Owner:** `sudo npx playwright install-deps webkit` (in frontend or admin), then run WebKit; check the GitHub Actions runs after the next push.
4. S1 remainder: frontend screens (sign-up, sign-in, confirm, forgot/reset, account, sessions, login activity) and admin screens (sign-in with MFA enrolment, staff, invitations, riders, audit log), each with the Q-17 message catalogue (`en`, `ne` keys empty for a translator) and `Intl` formatting; then role create/edit (P2), public profile, rider-link, overview.

## Important Decisions
- Q-17 and Q-27 decided by the owner on 2026-11-29 (RISKS); Q-03 settled by Q-27 (MFA required, no grace period).
- TD-25: SameSite=Strict, derived CSRF token, two-step staff sign-in, own TOTP, Pwned Passwords (fail open), no permissions table.
- **Repository layout (Q-29), facts:** TD-01 is titled "Three independent applications **in one repository**", but its body (already in the first commit, 171e4e1) says one repository per project, citing an "owner direction 2026-11-27"; CLAUDE.md, roadmap 3.1 and memory say the same. The heading was never updated and no separate decision entry records the change. The owner has since pushed to all three. Whether that direction was the owner's or a misreading of "independent projects connected only through the API" cannot be settled from the files; the owner decides.
- Owner rules unchanged: Claude never pushes and never adds Claude attribution to commits.

## Earlier sessions (summary)

See `reports/sessions/` for sessions 1–3. Session 3 (2026-11-27): Phase 4 backend foundation (registry, guards, audit, OpenAPI, worker), committed and pushed by the owner on 2026-11-29 as "fixed". The repository section below is **under question (Q-29)**.

## Repositories (2026-11-27, owner direction)
Three separate git repositories, connected only through the HTTP API, checked out side by side in `/var/www/html/Road-trip-node/`:

| Folder | Remote | `develop` | Notes |
|---|---|---|---|
| `backend/` | git@github.com:sanjoprajol12/Road-trip-web.git | bf09f0d (= origin, 2026-11-29) | also holds docs, handoff, reports, CLAUDE.md |
| `frontend/` | git@github.com:sanjoprajol12/Road-trip-front.git | 95a9217 (= origin) | new repository |
| `admin/` | git@github.com:sanjoprajol12/Road-trip-admin.git | 2e24dc3 (= origin) | its parent 8a8c7f5 still carries a `Co-Authored-By: Claude` trailer on GitHub |

- `develop` in Road-trip-web and Road-trip-admin was **replaced** (owner choice). Before that, the old heads were pushed to `laravel-develop-2026-11-27` (web c84ae88, admin 4fcd155), and `push --force-with-lease` was pinned to those commits. `main` is untouched in both (web 8f2638b, admin f4a5bf0). The local clones in `/var/www/html/Road-trip` are unchanged; the old admin clone still has 2 uncommitted changes that exist only there.
- Each repository's CI is `.github/workflows/ci.yml`. The web apps' CI checks out Road-trip-web to start an API for browser tests. **If Road-trip-web is private**, add a `BACKEND_REPO_TOKEN` secret (fine-grained, read-only contents) to Road-trip-front and Road-trip-admin. CI has not been observed running yet (no `gh` CLI here).
- The root folder is no longer a repository; it only has a pointer `CLAUDE.md`.
