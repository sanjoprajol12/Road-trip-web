# My Ride Nepal (Node rebuild): working instructions

Read first, every session: `handoff.md` (in this repository), then `docs/architecture/IMPLEMENTATION_ROADMAP.md` and the docs for the area you touch.

## What this is
A Node.js rebuild of My Ride Nepal, a motorcycle travel planning, rider knowledge and community platform for Nepal. Requirements: `docs/architecture/REQUIREMENTS_INVENTORY.md`. Open decisions: `docs/architecture/RISKS_AND_OPEN_QUESTIONS.md`.

- The **old Laravel/Vue implementation** used to be at `/var/www/html/Road-trip` (reference only; never copy code from it). **Local copy deleted on 2026-11-29 by the owner's decision (overrides Q-20's "never deleted" for the local folder):** it was archived first to `~/archives/Road-trip-old-laravel-2026-11-29.tar.gz` (owner-only permissions; all 3,042 files and its three git repositories verified identical before deletion; `node_modules` and `vendor` left out, lockfiles kept). The committed history also remains on GitHub (Road-trip-web and Road-trip-admin `main` and `laravel-develop-2026-11-27`). To consult it, extract the archive into a scratch folder; never connect to its databases.
- **Repository layout (owner, 2026-11-29): three separate repositories, no combined repository.** The one-repository plan (Q-29/TD-26) was reversed. Never create a repository in `/var/www/html/Road-trip-node` itself or on GitHub; never change these remotes.
- **Three separate git repositories connected only through the HTTP API**, checked out side by side in `/var/www/html/Road-trip-node/`:
  - `backend/` → git@github.com:sanjoprajol12/Road-trip-web.git (`develop`): Express 5 + TS + Drizzle + PostgreSQL. Owns the database (`database/init.sh`, `scripts/dev-infra.sh`) **and the project documentation** (`docs/`, `handoff.md`, `reports/`, this file).
  - `frontend/` → git@github.com:sanjoprajol12/Road-trip-front.git (`develop`): public website, React.
  - `admin/` → git@github.com:sanjoprajol12/Road-trip-admin.git (`develop`): staff portal, React.
- Each repository has its own package.json, lockfile, `.env`, `.gitignore`, tests, build, README and `.github/workflows/ci.yml`. No root `package.json`, no workspaces, no shared package, and nothing in one repository reads, imports, builds or starts another's files. The web apps reach the API only at a URL (`/api` proxy, `API_TARGET`, `E2E_API_URL`); their CI checks out this repository only to start an API for browser tests. The API contract is the OpenAPI document; each web app generates its own types from it.
- `Road-trip-web` and `Road-trip-admin` used to hold the old Laravel/Vue app. On 2026-11-27 the owner chose to **replace `develop`** with the Node code; the old code stays on `main` and on the backup branch `laravel-develop-2026-11-27`, and in the archive `~/archives/Road-trip-old-laravel-2026-11-29.tar.gz` (the local clones were deleted on 2026-11-29).

## Rules
- Phase gates: do not start a phase or stage without owner approval of the previous one. Planning was approved and Phase 3 (foundation) completed on 2026-11-27; Phase 4 completed and was committed by the owner on 2026-11-29; S1 (identity and access) is in progress: S1.1 (staff MFA first enrolment) and S1.2 (admin enrolment, invitation, sign-in, sign-out, guards) are done and pushed by the owner (backend 212837b + b5f88c4, frontend 8d0925d, admin 8146a21, 2026-11-29); S1.2b was implemented and pushed by the owner; S1.3 was split (owner, 2026-11-30): S1.3a (role API and Roles screen) is implemented and waiting for review (session 21); S1.3b (Staff, Riders, Audit log screens) waits for explicit approval. Current state: `handoff.md` top section.
- The old app is a reference only (Q-20): never delete, modify or migrate its data. Any import goes through the S16 audit and plan, approved by the owner.
- Verify a dependency (maintenance, licence, security, compatibility) before installing it, and record it in TD-24.
- **Never `git commit` or `git push`, even if asked later** (owner rules, 2026-11-27 and 2026-11-29): the owner commits and pushes every repository. Leave changes uncommitted; when a commit or push is needed, give the exact files and commands.
- **No Claude or AI attribution** in commits or PR text: no `Co-Authored-By` trailers (owner rule, 2026-11-27).
- No deployments, purchases or new external services without the owner asking in that session.
- New dependency → a line in `docs/architecture/TECHNICAL_DECISIONS.md` saying why.
- Never invent content (destinations, routes, prices, distances, times, reviews, riders, photos). Dev seed rows have `is_dev_seed = true` and are labelled in the UI.
- Business rules and authorization live only in the backend. Every route is classified; staff routes name a permission; foreign records answer 404.
- Migrations run as `mrn_owner`; the app runs as `mrn_app` (DML only). Grants live in migrations.
- Follow `docs/design/DESIGN_SYSTEM.md`: Lucide icons, no emojis, tokens only.
- A requirement is done only when its Impl and Test columns in the inventory are filled and the test ran.
- End of every session: run the checks, update `handoff.md` (the brief's format), and write `reports/sessions/<date>-session-NN-<topic>.html`.

## Commands
- Infrastructure (backend repository): `npm run db:up` / `npm run db:down` (Docker, no Compose plugin needed; passwords in `.env.infra`)
- All checks, per project: `npm run check` (lint, typecheck, format, tests, build, production audit)
- Per project: `npm run dev | test | lint | typecheck | build`
- Browser tests: in the backend repository, `npm run build && npm run start:e2e` (API on :4001, `myridenepal_e2e`); then in `frontend/` or `admin/`, `npm run test:e2e` (`E2E_API_URL` overrides the API address)
- Admin browser tests (S1.2) also need staff fixtures and the E2E origin: start the API with `ADMIN_URL=http://localhost:4274 npm run start:e2e` (`.env.e2e` sets `BREACHED_PASSWORD_CHECK=false`: no external calls in E2E), run `ADMIN_URL=http://localhost:4274 npm run e2e:staff-fixtures -- --out <file outside the repositories> --sets chromium,firefox,mobile`, then in `admin/` `E2E_STAFF_FIXTURES=<file> npm run test:e2e` within 15 minutes. Rate limits are in memory per API process (30 set-up links and 30 invitation acceptances per 10 minutes per IP); restart the API to reset them
- Backend tests run only against `myridenepal_test`; E2E only against `myridenepal_e2e`
- Never `pkill -f` with a pattern that also matches the shell running it; stop servers by port

## Ports (development)
API 4000 · frontend 5273 · admin 5274 · PostgreSQL 5442 · Mailpit 8035 (UI) / 1035 (SMTP). The old project uses 5432/54322/54324: leave those alone.
