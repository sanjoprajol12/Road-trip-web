# Technical Decisions

Status: **Accepted** by the owner on 2026-11-27, on the condition that every dependency is verified for maintenance, licensing, security and compatibility before installation (done in TD-24, which changed three choices: no `react-leaflet`, TypeScript 6.0/5.9 instead of 7, and `eslint-plugin-jsx-a11y-x`). TD-07 is confirmed by Q-02. Any decision that is later changed gets a new entry; the old one is not edited away.

Each entry gives the context, the options considered, the decision and its consequences. Library choices were checked for maintenance, licence, security record and complexity. Versions are pinned in Phase 3, after checking the current release notes.

Environment found on 2026-11-27: Node 24.18, npm 12.0, Docker 29, psql 18 client. The old project's PostgreSQL 17 and Mailpit containers are running on this machine. This project uses its own containers and ports and never connects to them.

---

## TD-01 Three independent applications in one repository

- **Status (2026-11-29):** the repository part was superseded by TD-26, which the owner then **reversed the same day**: the three repositories below remain the layout. Earlier note:: the owner approved **one parent repository** holding the three applications (Q-29). The independence rules below still apply unchanged. The "Repositories" bullet describes the layout as it was built on 2026-11-27 and stays until the migration (REPOSITORY_MIGRATION_PLAN.md) is executed; this heading was not updated when that bullet was written, which is how the discrepancy arose.

- **Context:** the brief requires `backend/`, `admin/` and `frontend/`, each with its own `package.json`, lockfile, configuration, tests, build and deployment. No npm workspaces and no shared runtime package.
- **Decision:** three separate npm projects, **connected only through the HTTP API** (owner direction 2026-11-27, which replaced the earlier root `package.json` with convenience scripts). There is no root `package.json`, and no project reads, imports, builds or starts another project's files. Each has its own `.gitignore`, `npm run check` and CI workflow. Infrastructure that belongs to the database (local Docker setup, role and database init) lives in `backend/`, because the backend owns its database. Browser tests reach a running API by URL (`E2E_API_URL`).
- **Repositories as built on 2026-11-27 (recorded then as an owner direction; replaced by TD-26):** one git repository per project: backend → `Road-trip-web`, frontend → `Road-trip-front`, admin → `Road-trip-admin`, all on `develop`. The old Laravel/Vue code in `Road-trip-web` and `Road-trip-admin` was replaced on `develop`, and kept on `main` and the backup branch `laravel-develop-2026-11-27`. The project documentation lives in the backend repository. Each web app's CI checks out the backend repository only to start an API for its browser tests.
- **API contract without shared code:** the backend publishes an OpenAPI document (TD-12). Each frontend generates its own TypeScript types from it at development time with `openapi-typescript` (a dev dependency of each frontend, output committed). Types are copied, not imported, so there is no runtime coupling, and CI fails if the generated types are out of date.
- **Accepted duplication:** each frontend has its own small `fetch` wrapper, date formatting and design tokens (about 150 lines). Duplicating that is cheaper than coupling three deployables.

## TD-02 Delivery in vertical slices

- **Context:** the brief's Phases 6 (admin) and 7 (frontend) come after Phase 5 (core features), but each Phase 5 feature also includes "implement frontend functionality".
- **Decision:** each stage delivers the database, API, admin screens and public screens of one product area together, tested end to end. Phases 6 and 7 become completion passes (navigation, dashboards, consistency, polish), not the first time a screen is built.
- **Why:** an API without its screens hides design mistakes for months, and the owner can see working software after every stage.

## TD-03 Backend runtime: Node.js 24 LTS, Express 5, TypeScript, ESM

- **Options:** Express 5 (required by the brief), Fastify, NestJS.
- **Decision:** Express 5 as the brief specifies. Express 5 forwards rejected promises from async handlers to the error middleware, so no `asyncHandler` wrapper is needed.
- **TypeScript:** `strict` mode. Development runs with `tsx watch`; production runs the `tsc` build output on plain `node`. `"type": "module"`.
- **Node:** 24 (installed; LTS until April 2028). `engines` field and `.nvmrc` pin it.

## TD-04 Database access: Drizzle ORM

| Option | For | Against |
|---|---|---|
| Prisma | popular, good docs, generated client | schema language cannot express CHECK constraints, partial unique indexes or triggers without hand-editing SQL; row locks (`FOR UPDATE`) need raw SQL; heavier runtime and engine |
| **Drizzle** | schema in TypeScript; queries read like SQL; supports CHECK, partial indexes, `.for('update')`, transactions; small, no engine; generates reviewable SQL migrations | younger API, smaller ecosystem |
| Kysely + SQL migrations | very explicit, typed SQL | schema and types written separately; more code |
| raw `pg` | nothing hidden | no types, more boilerplate, injection risk if misused |

- **Decision:** Drizzle ORM with the `pg` (node-postgres) driver and `drizzle-kit` for migrations.
- **Why:** this product leans on database rules (CHECK constraints, partial unique indexes, row locks for event capacity, triggers that keep the audit log append-only). Drizzle expresses most of these in its schema and lets the rest live in plain SQL migrations. Its queries look like the SQL they produce, which helps someone learning both.
- **Consequence:** triggers and `GRANT`/`REVOKE` statements live in hand-written SQL migration files, reviewed like code.

## TD-05 Migrations and database roles

- `drizzle-kit generate` writes SQL migrations into `backend/database/migrations/`. Every file is read before it is committed, and hand-written migrations are added for triggers, functions and privileges.
- Two roles: **`mrn_owner`** owns the schema and runs migrations; **`mrn_app`** is what the running API uses (SELECT/INSERT/UPDATE/DELETE only, no DDL, not a superuser). Privileges are granted **inside migrations**, so no setup script can undo them. A test checks them (lesson from the old project).
- Migrations only move forward in shared environments. A rollback is a new migration. Each migration says whether it can be reversed safely.
- **PostgreSQL 18** locally (Docker). It has a native `uuidv7()`: time-ordered UUID keys that index well and do not reveal record counts. PostGIS depends on Q-15; the Docker image includes it, so turning it on is one migration.

## TD-06 Sessions: server-side, opaque tokens in HttpOnly cookies (not JWT)

| Option | For | Against |
|---|---|---|
| JWT access + refresh tokens | stateless checks | revocation needs a denylist; suspension and "sign out everywhere" are not instant; tokens in JS storage are an XSS target |
| **Server-side sessions** | instant revocation (suspension, password change, role change, sign out everywhere); nothing sensitive in the browser | one indexed database read per request |

- **Decision:** a 32-byte random token in an `HttpOnly; Secure; SameSite=Lax; Path=/` cookie. The database stores only its SHA-256 hash (`rider_sessions` / `staff_sessions`), with an idle expiry and an absolute expiry. About 100 lines of our own code; no session library. This follows the pattern the Lucia project documents.
- **Why:** the requirements say suspensions and revocations take effect on the next request (G18, D3, P7). Sessions do that natively.
- **Cost:** a primary-key lookup per request. Fine at this scale; a short in-memory cache can be added if measurements show a need.

## TD-07 Separate rider and staff identities (confirmed, Q-02)

- **Decision:** separate tables, sessions, cookies, sign-in endpoints and reset tokens for riders and staff. The API selects the audience by path (`/api/v1/admin/*` = staff). An optional, explicit link from a staff account to its holder's rider account feeds the no-self-review rule (G13).
- Public rider registration can only ever create a row in `users`; no request field can create or upgrade a staff account (tested, SA-5).

## TD-08 Password hashing: Argon2id

- **Decision:** `@node-rs/argon2`: Argon2id with OWASP-recommended parameters, verified in constant time. Prebuilt binaries, so no compiler is needed on the server.
- **Alternative:** `bcrypt`/`bcryptjs`, kept only as the fallback if the binding fails on the host (RK-09).

## TD-09 CSRF protection

- Cookies are `SameSite=Lax` and the API is same-origin (TD-10). State-changing requests additionally need:
  1. an `X-CSRF-Token` header equal to the token stored on the session (a synchronizer token). The token is returned by `GET …/auth/session` and rotated at sign-in;
  2. an `Origin` header (or `Referer` fallback) in the allowed list.
- Sign-in and password-reset requests have no session yet: they need the `Origin` check and rate limits.
- No library: about 30 lines of middleware, with tests.

## TD-10 Same-origin deployment through a reverse proxy

- Each frontend is served from its own host (for example `myridenepal.com` and `staff.myridenepal.com`). The host forwards `/api/*` to the backend. In development the Vite dev server does the same through `server.proxy`.
- **Why:** cookies stay first-party and host-only, CORS stays closed (no `Access-Control-Allow-Origin`), and no frontend ever needs an API URL in its bundle.
- **Fallback:** if a host cannot proxy, the backend allows exact origins from `CORS_ALLOWED_ORIGINS` with credentials. Off by default.

## TD-11 Validation with Zod at every trust boundary

- Request body, query and parameters are validated by Zod schemas declared on each route; unknown keys are stripped. Environment variables are validated at startup, so a missing secret stops the server with a clear message.
- The frontends use Zod too, through `@hookform/resolvers`, for form feedback only. The backend never trusts it.

## TD-12 API documentation from the validation schemas

- **Decision:** generate an OpenAPI 3.1 document from the same Zod schemas the routes validate with (`zod-openapi` or Zod's native JSON Schema export; chosen in Phase 4 after testing both with the pinned Zod version). It is served at `/api/docs` in non-production environments only, and also written to `backend/openapi.json`, which is committed.
- **Why:** documentation that is generated from the validators cannot drift from them (the old project's API docs did).

## TD-13 Background work: pg-boss (PostgreSQL), no Redis

- **Needed for:** sending email, scheduled jobs (automatic outdating, retention cleanup, deletion processing, evidence expiry, CMS scheduling), retrying file deletions.
- **Options:** BullMQ (needs Redis), node-cron in the API process (jobs lost on restart, run twice with two instances), **pg-boss** (a job queue and cron scheduler stored in PostgreSQL).
- **Decision:** pg-boss, run by a separate `worker` entry point of the backend (same package, same codebase: `npm run worker`).
- **Why:** durable, retries, schedules run exactly once even with several instances, and no new infrastructure (RK-13).

## TD-14 Logging and monitoring

- `pino` + `pino-http`: JSON logs with a request id. Passwords, tokens, cookies, emails and request bodies are redacted by configuration.
- Error monitoring is chosen with the host (Q-19). Until then: structured logs, `/health/live` and `/health/ready` (checks the database), and a written alerting plan.

## TD-15 Uploads and images

- `multer` with memory storage and limits: 8 MB, 1 file per field, and a request count limit.
- Every image is decoded by `sharp`, which rejects anything that is not a real JPEG, PNG or WebP, enforces pixel limits, and re-encodes to WebP. Re-encoding strips EXIF and GPS data (RK-08). Responsive sizes are generated (640, 1280).
- A storage interface with two implementations: local disk (development and test only; production refuses to start with it) and S3-compatible via `@aws-sdk/client-s3` (Q-13). Private files are served only through authorized endpoints or short-lived signed URLs.

## TD-16 Email

- `nodemailer` over SMTP. **Mailpit** in Docker for development, on its own ports. SMTP credentials come from settings (S8, encrypted) or from the environment.
- Emails are sent by the worker (TD-13), never inside a request, so a slow mail server cannot slow sign-up.

## TD-17 Frontend stack (admin and frontend)

| Concern | Choice | Why |
|---|---|---|
| Framework | React 19 + Vite + TypeScript strict | required |
| Routing | React Router (data/library mode) | standard and stable; framework mode only if Q-16 picks server rendering |
| Server state | TanStack Query | caching, retries, loading and error states without hand-written effects |
| Client state | React state and context; **no Zustand at first** | the brief allows it only when it is really needed; nothing needs it yet |
| Forms | React Hook Form + Zod | required; accessible error wiring |
| Styling | Tailwind CSS v4 with design tokens in `@theme` | tokens from `DESIGN_SYSTEM.md` become utilities; no runtime CSS-in-JS |
| Accessible primitives | Radix UI primitives, only for dialog, popover, dropdown menu and tabs (the controls that are hard to make accessible by hand) | focus management and ARIA done right; unstyled, so they follow the design system |
| Icons | `lucide-react` (Q-22) | one consistent set, tree-shaken |
| Maps | Leaflet 1.9 used directly through one small `useLeafletMap` hook per app (no `react-leaflet`: its Hippocratic-2.1 licence is not OSI-approved, see TD-24); tile URL from settings | free, BSD-2-Clause; works with any tile provider (RK-06) |
| Fonts | Fontsource (self-hosted) | no Google requests from visitors' browsers; works offline (F19) |
| Dates | `Intl.DateTimeFormat` / `Intl.RelativeTimeFormat` in `Asia/Kathmandu` | built into browsers; no date library |

## TD-18 Testing

| Layer | Tool | Notes |
|---|---|---|
| Backend unit + integration | Vitest | business rules, state transitions, policies |
| API | Vitest + Supertest against a **real PostgreSQL test database** | no database mocks: constraints, locks and triggers are part of the behaviour. Each test file runs in a transaction that is rolled back |
| Route authorization | one test that lists every registered route and fails if a route is unclassified or a staff route names no permission | the guard against forgotten checks (G15) |
| Components | Vitest + React Testing Library + `jsdom` | forms, states, permission-dependent UI |
| End to end | Playwright (Chromium, Firefox, WebKit, a mobile viewport) + `@axe-core/playwright` | against built apps and an isolated E2E database |
| Concurrency | tests that fire parallel requests (event capacity, last administrator, double moderation) | RK-07 |

Tests that fail are fixed, not skipped or weakened.

## TD-19 Rate limiting

- `express-rate-limit` per route group (sign-in 5/min per email+IP, sign-up and reset per IP per hour, contributions and uploads per rider per day, a general API limit).
- **Store:** in memory while there is one backend instance; switch to a PostgreSQL-backed store before running a second instance. That limit is written in the code as a `shortcut:` comment.

## TD-20 Security headers

`helmet` on the API (strict CSP `default-src 'none'`, `frame-ancestors 'none'`, nosniff, referrer policy, HSTS in production). The frontend hosts send their own CSP (`script-src 'self'`, map tile host in `img-src`). The configuration is in each app's deployment config.

## TD-21 Data conventions

- IDs: UUID (`uuidv7()` default in the database). Slugs for public URLs.
- Times: `timestamptz` in UTC; observation dates are `date`. Shown in `Asia/Kathmandu`.
- Money: `numeric(12,2)` with an `_npr` suffix. NPR only (no currency column), because no money moves through the platform (Q-01).
- Coordinates: `numeric(9,6)` latitude/longitude with a Nepal bounding-box CHECK; a PostGIS `geography` column generated from them if Q-15 is approved.
- Naming: tables plural `snake_case`; JSON API fields `camelCase` (Drizzle maps them).
- Soft delete only where restore is a requirement (editorial content). Rider data is really deleted (privacy).

## TD-22 Code quality tooling

ESLint 10 (flat config) + `typescript-eslint` + `eslint-plugin-react-hooks` + `eslint-plugin-jsx-a11y-x` (the maintained es-tooling fork; the original `eslint-plugin-jsx-a11y` does not support ESLint 10, and ESLint 9 is deprecated) in the React apps; Prettier. Run in CI and as npm scripts in each app. No git hooks at first (they slow every commit; CI catches the same problems).

## TD-23 Local development environment

`backend/scripts/dev-infra.sh` (`npm run db:up` / `db:down` in the backend) starts only **infrastructure**: `postgis/postgis:18-3.6` on port **5442** and Mailpit `v1.31.3` on ports **8035/1035**, bound to 127.0.0.1. These differ from the old project's ports, so both can run side by side. The three apps run with `npm run dev` in their own folders, on ports 4000 (API), 5273 (frontend) and 5274 (admin); E2E uses an API on 4001 (`npm run start:e2e` in the backend) and previews on 4273/4274. No app depends on the script at runtime.

**Changed during Phase 3:** the plan named a `docker-compose.yml`, but the Docker Compose plugin is not installed on the development machine (installing it needs `sudo`). The script uses plain `docker run`, so it works anywhere Docker does. `backend/database/init.sh` creates the roles and the three databases on first start and is reused by CI.

## Dependency budget (backend)

Runtime: `express`, `zod`, `drizzle-orm`, `pg`, `@node-rs/argon2`, `pino`, `pino-http`, `helmet`, `express-rate-limit`, `multer`, `sharp`, `nodemailer`, `pg-boss`, `@aws-sdk/client-s3` (only when Q-13 is decided), an OpenAPI generator (TD-12). Development: `typescript`, `tsx`, `drizzle-kit`, `vitest`, `supertest`, `eslint`, `prettier`, `@types/*`. Any addition needs a line in this file saying why.

## TD-24 Dependency verification (2026-11-27, before Phase 3)

Checked against the npm registry on 2026-11-27: latest version, licence, latest publish date, deprecation, Node engine range, and peer dependency ranges. Node 24.18 satisfies every engine range below. A security check (`npm audit`) runs after each install, and its result is recorded in the session report.

### Decisions the check changed

| Finding | Decision |
|---|---|
| `react-leaflet` 5.0.0 is licensed **Hippocratic-2.1** (not OSI-approved; usage restrictions) | Rejected. Use `leaflet` (BSD-2-Clause) directly through a small hook |
| `typescript` latest is **7.0.2** (native port), but `typescript-eslint` 8.74 needs `<6.1.0` and `openapi-typescript` 7.13 needs `^5.x` | Backend pins **TypeScript 6.0.3**; both frontends pin **5.9.3** (they need `openapi-typescript`). Revisit when the tools support 7 |
| `eslint-plugin-jsx-a11y` 6.10.2 (last release 2024-10) supports ESLint ≤ 9, and ESLint 9 is **deprecated** | Use ESLint 10 with `eslint-plugin-jsx-a11y-x` 0.2 (MIT, es-tooling, ESLint 9–10). If it proves unreliable, drop the lint rules and keep the axe tests, which cover the same ground at runtime |
| `leaflet` latest stable 1.9.4 is from 2023-05; 2.0 is in beta | Use 1.9.4 (stable, widely used); move to 2.x only after its stable release |

### Backend (Phase 3 installs marked ●; the rest are installed in the stage that needs them)

| Package | Version | Licence | Last release | Notes |
|---|---|---|---|---|
| ● express | 5.3.0 | MIT | 2026-10 | Node ≥ 18 |
| ● zod | 4.6.7 | MIT | 2026-10 | no dependencies |
| ● drizzle-orm | 0.45.4 | Apache-2.0 | 2026-10 | peer `pg >= 8` |
| ● pg | 8.23.1 | MIT | 2026-09 | |
| ● pino / pino-http | 10.4.0 / 11.0.0 | MIT | 2026-10 / 2025-10 | |
| ● helmet | 8.3.0 | MIT | 2026-07 | no dependencies |
| express-rate-limit | 8.7.5 | MIT | 2026-11 | Phase 4 |
| @node-rs/argon2 | 2.2.2 | MIT | 2026-10 | prebuilt binaries; S1 |
| multer | 2.5.0 | MIT | 2026-10 | S2 |
| sharp | 0.35.5 | Apache-2.0 | 2026-09 | Node ≥ 20.9; S2 |
| nodemailer | 10.6.1 | MIT-0 | 2026-11 | Phase 4 |
| pg-boss | 12.40.0 | MIT | 2026-11 | Node ≥ 22.12; Phase 4 |
| @aws-sdk/client-s3 | 3.1178.0 | Apache-2.0 | 2026-11 | only after Q-13 |
| zod-openapi | 6.0.3 | MIT | 2026-11 | peer `zod ^4`; preferred over `@asteasolutions/zod-to-openapi` 9.1.0 (last release 2026-07); final pick in Phase 4.6 |
| ● dev: typescript 6.0.3, tsx 4.23.15, drizzle-kit 0.31.11, vitest 5.1.2, supertest 7.3.2, eslint 10.15.0, typescript-eslint 8.74.0, @eslint/js 10.0.1, globals 17.14.0, prettier 3.10.1, @types/node, @types/express 5, @types/pg, @types/supertest | — | MIT / Apache-2.0 | all 2025-12 or newer | vitest needs Node 22/24/≥26 ✓ |

### Frontend and admin

| Package | Version | Licence | Last release | Notes |
|---|---|---|---|---|
| ● react / react-dom | 19.3.1 | MIT | 2026-10 | |
| ● react-router | 8.5.3 | MIT | 2026-11 | Node ≥ 22.22 for tooling ✓ |
| ● @tanstack/react-query | 5.108.4 | MIT | 2026-11 | |
| ● tailwindcss / @tailwindcss/vite | 4.3.5 | MIT | 2026-11 | peer vite ≤ 8 ✓ |
| ● lucide-react | 1.82.0 | ISC | 2026-11 | |
| ● @fontsource/barlow, @fontsource/barlow-condensed, @fontsource-variable/source-serif-4 | 5.3.x | OFL-1.1 | 2026 | admin uses Barlow only |
| react-hook-form / @hookform/resolvers | 7.92.0 / 7.0.9 | MIT | 2026-11 | first form (S1) |
| @radix-ui/react-dialog (and other primitives as needed) | 1.3.1 | MIT | 2026-10 | when the first dialog is built |
| leaflet | 1.9.4 | BSD-2-Clause | 2023-05 | S4 |
| openapi-typescript | 7.13.0 | MIT | 2026-02 | peer TS ^5 → frontends pin TS 5.9.3; Phase 4.6 |
| ● dev: vite 8.4.0, @vitejs/plugin-react 6.3.0, typescript 5.9.3, vitest 5.1.2, jsdom 31.0.1, @testing-library/react 16.3.3, @testing-library/jest-dom 8.0.0, @testing-library/user-event 14.6.13, eslint 10.15.0, typescript-eslint 8.74.0, eslint-plugin-react-hooks 7.1.1, eslint-plugin-react-refresh 0.5.8, eslint-plugin-jsx-a11y-x 0.2.0, prettier 3.10.1, @types/react, @types/react-dom | — | MIT | 2026 | |
| ● dev: @playwright/test 1.65.1 | — | Apache-2.0 | 2026-11 | |
| dev: @axe-core/playwright 4.14.1 | — | **MPL-2.0** (file-level copyleft; dev-only, never shipped in a bundle) | 2026-11 | first a11y E2E (S1) |

Versions are pinned **exactly** in the backend (`save-exact`) and with `^` in the frontends (their lockfiles pin the exact tree). Each app commits its `package-lock.json`.

### Install results (Phase 3, 2026-11-27)

| App | `npm audit` (all) | `npm audit --omit=dev` | Handling |
|---|---|---|---|
| backend | 4 moderate | 0 | **Accepted:** all four are one advisory (GHSA-67mh-4wv8-2f99) in the esbuild 0.18 that `drizzle-kit` (dev only) bundles through `@esbuild-kit`. It affects esbuild's dev server, which drizzle-kit never starts. The suggested "fix" downgrades drizzle-kit to 0.18 (breaking). Re-check on each drizzle-kit release |
| frontend, admin | 0 | 0 | `eslint-plugin-jsx-a11y-x` 0.2.0 pulled `minimatch` 10.2.6 (GHSA-g3hv-75wg-m249, moderate). A scoped npm `overrides` entry gives it `minimatch` 11.0.9, the version ESLint itself uses; lint verified working |

**Phase 4 installs (2026-11-27), re-checked against the registry on install day:** `express-rate-limit` 8.7.5, `pg-boss` 12.40.0, `nodemailer` 10.6.1 (+ `@types/nodemailer` 8.0.2), `zod-openapi` 6.0.3 in the backend; `openapi-typescript` 7.13.0 in both web apps (dev only). `npm audit` 0 in all three after install (backend full audit still shows the accepted drizzle-kit/esbuild advisory). **TD-12 decided:** `zod-openapi` (uses Zod 4's native `.meta()`, no monkey-patching, active releases); `@asteasolutions/zod-to-openapi` not installed.

**pg-boss and least privilege:** its schema is installed by migration `0003_pgboss` from `getConstructionPlans('pgboss')` (outer BEGIN/COMMIT removed so it runs in the migration transaction). The app connects with `migrate: false`, `createSchema: false` and `reindex: false` (REINDEX needs ownership). Queues are created non-partitioned, which is plain DML. Upgrading pg-boss needs a migration generated with `getMigrationPlans()`.

**S1 install (2026-11-29), re-checked against the registry on install day:** `@node-rs/argon2` 2.2.2 (MIT, last release 2026-10, prebuilt binaries for 13 platforms as optional dependencies, no install scripts, no runtime dependencies). `npm audit --omit=dev` 0 after install. No other package: TOTP, AES-GCM, tokens and cookie reading use `node:crypto` and a few lines of our own (TD-25).

npm 12 blocks dependency install scripts by default; esbuild's postinstall was blocked, and nothing needed it (verified: tsx, Vite and Vitest run). Approve install scripts only per package, after reading them.

## TD-25 Accounts and sessions as built in S1 (2026-11-29)

Applies Q-17 and Q-27. Where it differs from an earlier entry, this entry wins; the earlier text stays as written.

- **`SameSite=Strict`, not Lax (changes TD-06).** The web apps call the API only through same-origin `fetch`, so no cross-site request ever needs the cookie. Strict also covers top-level cross-site navigations that Lax lets through.
- **CSRF token derived, not stored (changes DATABASE_DESIGN §3.1 `csrf_token_hash`).** `HMAC-SHA256(key = session token, "csrf")`: bound to the session, rotates with it, no column, nothing to leak. Checked on every unsafe request that carries a session (TD-09 layer 1 stays).
- **Two-step staff sign-in.** The password creates a 10-minute "MFA pending" session; only `staff-account` routes (under `/api/v1/admin/auth/`) accept it. The registry gained that access class; every other `/admin` route still needs a permission, now with MFA done.
- **TOTP and AES-GCM in our own code (about 120 lines in `src/modules/auth/crypto.ts`)** rather than `otplib` or `speakeasy`: both are small, the algorithm is fixed by RFC 6238, and the RFC test vectors are in the tests. One dependency fewer in the security path.
- **Pwned Passwords range API** for breached passwords: the owner asked for it (Q-27, 2026-11-29). Only a 5-hex-character SHA-1 prefix is sent, with padding. It fails open after 3 s, so it is a safeguard, not a dependency of sign-up. `BREACHED_PASSWORD_CHECK` switches it off (tests, offline development).
- **No `permissions` table.** Permission keys live in the code registry; `role_permissions.permission_key` is text checked by the service. A table synced by migrations would duplicate the registry for no runtime benefit. Revisit if roles become editable by staff with free text.
- **Per-route rate limits** use the same in-memory `express-rate-limit` as TD-19, keyed by email + IP (sign-in, recovery), IP (sign-up) or session (codes). Same `shortcut:` and upgrade path.
- **Emails are queued** by the API through pg-boss and sent by the worker (TD-16). The API process starts a send-only queue client.
- **Languages (Q-17):** stable error codes for the web apps to translate; email texts in a per-locale catalogue with English fallback; `users.locale`; no machine translation.
- **Console command** `npm run staff` (development, through `tsx`) creates the first administrator or clears an authenticator. On a server run the built file: `node --env-file=.env dist/cli/staff.js …`.

## TD-26 One parent repository for the three applications (Q-29, owner decision 2026-11-29)

- **Status: reversed (owner, 2026-11-29).** **Reversed by the owner (2026-11-29, later the same day): keep the three separate repositories** (Road-trip-web, Road-trip-front, Road-trip-admin). No combined repository is created or pushed; R0 is cancelled. The combined copy that was built locally was never pushed and is kept aside, unused, at `/var/www/html/Road-trip-node.combined-unused-2026-11-29`. TD-01's three-repository layout stays in force; the rest of this entry is kept as the record of what was planned.

- **Decision:** one Git repository for the platform, with `backend/`, `frontend/` and `admin/` as independent applications, plus `docs/`, `reports/`, `handoff.md` and `CLAUDE.md` at the root. It is a single-platform repository, not a shared runtime package.
- **Unchanged from TD-01:** separate `package.json`, lockfile, dependencies and TypeScript configuration per application; independent install, test, build and deployment; no npm workspaces, no root `package.json`, no shared package; communication only through the documented HTTP API (OpenAPI, generated types per web app).
- **What changes:** one workflow per application under the root `.github/workflows/`, path-filtered; the web apps' CI starts the API from `backend/` in the same checkout instead of checking out a second repository; one place for documentation.
- **Migration:** `REPOSITORY_MIGRATION_PLAN.md`. Recommended method: a new parent repository built by moving each repository's history into its folder with one ordinary commit and merging the three, so **every existing commit keeps its hash** (no history rewrite, owner decision 2026-11-29 to keep admin 8a8c7f5 as published). Old repositories are kept, never deleted. Status (2026-11-29): owner approved the migration subject to final review; the parent repository has been **built locally** (`/var/www/html/my-ride-nepal`, no remote) and verified; **the GitHub repository is not created and nothing is pushed** until the owner reviews the final report. Until the push is verified, the three repositories of TD-01 remain the working layout.
- **Legacy branches (owner decision 2026-11-29):** the four Laravel branches (`main` and `laravel-develop-2026-11-27` in Road-trip-web and Road-trip-admin) are **not imported**. They stay, with their histories unchanged, in the original repositories, which remain as read-only references and are archived on GitHub only after the new repository is migrated and verified; never deleted.

## TD-27 S1 screen dependencies (owner decisions D1–D3, 2026-11-29)

Changes TD-17 "Accessible primitives" (the table row naming Radix UI) for dialogs only; the earlier text stays as written.

- **Dialogs: the native `<dialog>` element, not Radix Dialog (D2).** `showModal()` gives the inert background, the top layer and `Esc` without a dependency. Focus return and accessible names are verified in the browser tests and the manual NVDA + Firefox pass. Popover, dropdown menu and tabs are decided when a screen first needs them.
- **`qrcode` in the admin app only (D1),** to draw the authenticator QR code from the `otpauth://` URI **in the browser**. The secret is never sent to an external QR service. Verified under TD-24 before installation (licence, maintenance, provenance, compatibility); the result is recorded here when it is installed (S1.2).
- **`lucide-react` (icons, Q-22) and `@axe-core/playwright` (automated accessibility checks, dev only, MPL-2.0: not shipped in any bundle) (D3),** each verified under TD-24 before installation, in the app that first needs it. Axe never replaces the manual keyboard and screen-reader pass; VoiceOver is unavailable on this machine and is recorded as unverified.

**Applied in S1.2 (session 11, 2026-11-29; TD-24 checks done before installation, admin only):**

| Package | Version (exact) | Licence | Checked |
|---|---|---|---|
| `qrcode` | 1.5.4 (published 2024-08-05) | MIT | registry signature verified; **no provenance attestation** (predates it); 3 runtime dependencies (`dijkstrajs`, `pngjs`, `yargs` 15, the last for its CLI only): none of them reaches the browser bundle (checked in `dist/`); only `create()` is used and drawn as one SVG path, so no HTML is injected; types: a 10-line local declaration (`src/types/qrcode.d.ts`) instead of `@types/qrcode` |
| `lucide-react` | 1.84.0 | ISC | registry signatures + provenance attestation; React 19 peer range |
| `@axe-core/playwright` | 4.14.1 | MPL-2.0 (dev only, never shipped) | registry signatures + provenance attestation |

`npm audit`: 0 vulnerabilities; `npm audit signatures`: verified. The QR code library is loaded only with the enrolment screens (about 10.8 kB gzipped); the initial bundle is 116 kB gzipped.

- **Forms (owner decision C4): plain controlled React forms, not React Hook Form + Zod** (changes TD-17's "Forms" row for the admin app; the earlier text stays). Four small forms; validation mirrors the API's rules (lengths, 6-digit codes, email shape) on submit and on blur, and the server's field errors are mapped onto the same fields. The API remains the authority.
- **E2E staff fixtures (owner decision C2):** `backend/scripts/e2e-staff-fixtures.ts` (`npm run e2e:staff-fixtures`), outside the production build. It refuses every database but `myridenepal_e2e`, writes one file (mode 0600, never overwritten) only outside a git repository, and prints no secret. The admin E2E reads it from `E2E_STAFF_FIXTURES`; its teardown and a CI `always()` step delete it; Playwright traces, videos and screenshots are off for the spec that uses it, and no CI step uploads artifacts.
- **E2E origin:** the browser tests serve the portal at `http://localhost:4274` (vite preview), so the E2E API runs with `ADMIN_URL=http://localhost:4274` (admin CI workflow; locally as an environment override). With the dev value (5274) the origin check refuses every state-changing request.
- **Axe in Firefox:** Playwright 1.65.1's Firefox crashes the page on the next interaction after any axe scan (reproduced on a bare page); axe runs in Chromium and the mobile project only, until a Playwright update fixes it.
- **One-time-link rate limit (owner, 2026-11-29, session 12):** `enrolment/start` and `invitations/accept` moved from the recovery limit (5 per 10 minutes per email + IP, which collapsed to IP alone because these bodies carry no email) to their own `tokenLink` limit: **30 per 10 minutes per IP, a separate counter per endpoint** (`AuthLimits.tokenLink`, `limits.ts`). Every other limit is unchanged. Still in memory per process until R1.

**Applied in S1.4-P1 (session 23, 2026-12-03; frontend; owner approval of S1.4-P1 with decisions 1 and 2):**

- `lucide-react` **1.84.0** and dev `@axe-core/playwright` **4.14.1** installed in the frontend, pinned exactly, the same versions and checks as the admin rows above (TD-24). `npm audit --omit=dev`: 0 vulnerabilities. The full audit reports one critical advisory in `cross-spawn` 7.0.6 under `eslint` (dev only), present in all three repositories before this change: ISSUE-002.
- **E2E origin (frontend):** the browser tests serve the site at `http://localhost:4273`, so the E2E API runs with `APP_URL=http://localhost:4273` (frontend CI; locally as an environment override). The CI value was the dev port 5273, which only GET-only tests survived; it also decides where emailed links point.
- **Emails in the frontend browser tests (decision 1):** read from Mailpit (`frontend/e2e/mailpit.ts`, `MAILPIT_URL`), delivered by the backend worker (`node --env-file=.env.e2e dist/worker.js`); in CI a Mailpit service container (`axllent/mailpit:v1.34.0`, the local version) and the worker next to the API.
- Form and state components copied into the frontend from the admin (TD-01: no shared runtime package), with the dialog stand-in that focuses like browsers (S1.3b-P9).
- **E2E rider fixtures (owner decision, 2026-12-03, S1.4-P2):** registration is limited to 5 per hour per IP (unchanged), so the browser tests register through the API only in the sign-up journey (once per project, plus once in Chromium for the existing-address check: 5 in CI). Every other test uses riders from `backend/scripts/e2e-rider-fixtures.ts` (`npm run e2e:rider-fixtures`), with the staff fixtures' safeguards: refuses every database but `myridenepal_e2e`; one JSON file that must not exist yet, outside any git repository, mode 0600; prints only the path and counts; the frontend teardown deletes it, CI deletes it again. The frontend `global-setup.ts` checks mode 0600 on POSIX systems (CI, Linux, macOS); Windows has no POSIX modes (the admin finding), so there the file must sit in the user's own temporary folder. Riders are named per purpose (`header`, `existing`); a part adds a name when it needs one.

## TD-28 Queued emails encrypted at rest (session 13, 2026-11-29; owner review pending)

- **Context:** pg-boss stores job data as JSONB; email jobs carried one-time links (set-up, invitation, reset, confirmation) and addresses in plain text for up to 14 days (waiting) or 7 days (finished). Confirmed on `myridenepal_e2e` (one waiting job with a live link).
- **Options:** (a) shorter retention only: leaves the waiting window and the history; (b) a reference in the job and the link rebuilt by the worker: needs the token in plain text somewhere else; (c) **encrypt the job data** with the existing AES-256-GCM helper. Chosen: (c), plus start-up sealing of older jobs.
- **No new cryptography:** the existing `encrypt`/`decrypt` (Node's `crypto`, reviewed in S1, TD-25) and Node's `hkdfSync`. Hardened at the same time: decryption now requires a 12-byte IV and a full 16-byte tag (`authTagLength: 16`); GCM would otherwise accept a truncated tag.
- **Key:** HKDF-SHA256 from `MFA_ENCRYPTION_KEY`, label `mrn email job v1`, so no new secret to provision in development, tests, E2E and CI. Trade-off: it rotates together with the MFA key. A dedicated `EMAIL_JOB_KEY` can replace the derivation later without changing the job format (`v` marks the version).
- **Hardening after the review (session 15):** `decrypt` accepts only exactly three segments in canonical unpadded base64url (L2); send failures are rethrown as `email delivery failed (code, smtp, stage)` so pg-boss's stored error holds no recipient, reply or text (L1); the worker repeats the plain-job sweep every 10 minutes, not only at start-up (M2); deployment order, rollback, rotation and backups written in ACCOUNT_AND_SESSION_POLICY §4 (M1, M3).
- **Accepted technical debt (session 15):** L3, the email key rotates only with `MFA_ENCRYPTION_KEY` (a dedicated key later, same format); L4, plain jobs that are not valid emails are not sealed (direct database writes only). Neither needs an architectural change now.
- **Deployment (session 16):** compatibility by version (`882b703` and earlier plain; `212837b` sealed, worker reads both; `b5f88c4` hardening), the migration-first order, rollback limits (never below S1.1 once real staff exist; worker only after the queue holds no sealed job), the plain-job check query and its remedies are in ACCOUNT_AND_SESSION_POLICY §4. No code change.

## TD-29 S1.2b: session time limits, dialog, navigation (owner decisions E1–E6, 2026-11-29; review pending)

- **E1, expiry from the server:** `expiresAt: { idle, absolute }` in the staff session state, computed by the server after the request's own sliding; the absolute end never moves. The portal compares it with the server's clock from the response `Date` header (whole seconds), so a wrong computer clock does not move the warning. No polling: the session is read when a page needs it or the person chooses "Stay signed in". Additive OpenAPI change only.
- **Sign-out reason:** kept in a module value, not navigation state, because the route guard's own redirect can replace that state (seen in the browser tests).
- **E2, native `<dialog>`:** `admin/src/components/Dialog.tsx` (`showModal`, focus back to the trigger, Esc only with `onCancel`). jsdom has no dialog API: component tests use a small stand-in; the browser tests check the real behaviour.
- **E3:** `password/reset` uses `limit.tokenLink('staff-reset')`. **E4:** the E2E fixture script issues a reset token for its own fixture account (same safeguards). **E5:** `admin/src/features/nav` (items with an optional permission). **E6:** own-session list and "sign out everywhere" not built.
- **No new dependency.**

