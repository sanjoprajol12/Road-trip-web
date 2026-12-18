# My Ride Nepal: backend (API)

Express 5 + TypeScript (6.0) + Drizzle ORM + PostgreSQL 18. Independent app: its own dependencies, config, tests and build. Design: `docs/architecture/SYSTEM_ARCHITECTURE.md` §4, `docs/api/API_DESIGN.md`. **This repository also holds the project documentation** (`docs/`, `handoff.md`, `reports/`, `CLAUDE.md`) for all three repositories.

## Prerequisites

- Node 24 (`.nvmrc`), npm 12
- Docker, for the local database and mail server. This project owns them:
  `cp .env.infra.example .env.infra` (set three passwords), then `npm run db:up` (PostgreSQL 18 + PostGIS on 127.0.0.1:5442, Mailpit on 8035/1035). `npm run db:down` stops them; `bash scripts/dev-infra.sh reset` deletes the local data. `database/init.sh` creates the roles and databases on first start.

## Local MailHog option

For an existing loopback MailHog instance, use SMTP_HOST=127.0.0.1, SMTP_PORT=1025,
SMTP_SECURE=false and blank SMTP_USER and SMTP_PASSWORD in the private .env file.
Set MAIL_FROM to the complete display name and address. Node reads it literally.
Keep RIDER_EMAIL_VERIFICATION_MODE=required. The .env.example defaults still target Mailpit.

Start the API and one `npm run worker` with the updated environment. After
`npm run build`, run `node --env-file=.env scripts/check-mailhog.mjs`.
This queues two labeled previews in myridenepal_dev and verifies HTML and text
delivery in [MailHog](http://127.0.0.1:8025). Preview buttons open sign-up
and password recovery. Real one-time links are issued only by the account flows.
Keep the inbox private because it can contain account links.
Demo accounts still need to verify ownership.

## Setup

```bash
npm ci
cp .env.example .env            # set MRN_APP_PASSWORD from .env.infra
cp .env.test.example .env.test  # app + owner passwords; database myridenepal_test
cp .env.migrate.example .env.migrate   # owner role, dev database (migrations only)
npm run db:migrate
```

`DATABASE_URL` always uses the **app role `mrn_app`** (DML only). Migration credentials never go in these files (TD-05).

`MFA_ENCRYPTION_KEY` (64 hex characters, `openssl rand -hex 32`) encrypts staff authenticator secrets; changing it voids every enrolled authenticator. `BREACHED_PASSWORD_CHECK=true` checks new passwords against Pwned Passwords (only a 5-character hash prefix is sent).

### First staff account

Staff accounts come only from an invitation or this command (no public staff sign-up):

```bash
npm run staff -- create --email you@example.com --name "Your Name" --role admin   # asks for the password on stdin
```

The command prints a one-time set-up link (15 minutes): open it to set up an authenticator app (required); a password alone never starts set-up. Expired link: `npm run staff -- enrolment-link --email you@example.com`. Lost authenticator: `npm run staff -- reset-mfa --email you@example.com` (prints a new link). Never paste a set-up link into chat or tickets. On a server: `node --env-file=.env dist/cli/staff.js …`.

## Commands

| Command                                       | What it does                                                                                                         |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                                 | API on http://localhost:4000 with reload (`tsx watch`)                                                               |
| `npm test`                                    | Vitest + Supertest against the real `myridenepal_test` database (refuses any other database)                         |
| `npm run lint` / `typecheck` / `format:check` | ESLint, `tsc --noEmit`, Prettier                                                                                     |
| `npm run build` then `npm start`              | compile to `dist/` and run it with plain Node                                                                        |
| `npm run start:e2e`                           | run the build against the isolated `myridenepal_e2e` database on :4001 (`.env.e2e`), for the web apps' browser tests |
| `npm run check`                               | everything CI runs: lint, typecheck, format, tests, build, production audit                                          |

## Database and jobs

| Command                  | What it does                                                                                         |
| ------------------------ | ---------------------------------------------------------------------------------------------------- |
| `npm run db:generate`    | write a migration from the Drizzle schema (`src/database/schema.ts`); read the SQL before committing |
| `npm run db:migrate`     | apply migrations to the dev database with the **owner** role (`.env.migrate`)                        |
| `npm run db:migrate:e2e` | the same for `myridenepal_e2e` (`.env.migrate.e2e`)                                                  |
| `npm run worker`         | background jobs (pg-boss): sends the emails the API queues (confirmation, reset, invitations)        |
| `npm run openapi`        | regenerate `openapi.json` after changing routes (a test fails if you forget)                         |

Tests migrate `myridenepal_test` themselves before running.

## Adding a route

Declare it on the registry in the module's `*.routes.ts` and add the module to `src/routes.ts`. Never call `app.get()` or `router.post()` yourself: `tests/route-registry.test.ts` fails if a route bypasses the registry.

```ts
api.route({
  method: 'get',
  path: '/api/v1/admin/audit-logs',
  access: 'staff',
  permission: 'audit.view',
  summary: 'List audit entries',
  tag: 'Audit',
  query: z.object({ page: z.coerce.number().int().min(1).default(1) }),
  response: { description: 'Entries', schema: auditPage },
  handler: async ({ query }) => listAudit(query),
});
```

The access class decides the guard (`system`, `public`, `rider`, `rider-write`, `staff-account`, `staff` + permission). `staff-account` and permission-free `public` routes are allowed under `/api/v1/admin/auth/` only (staff sign-in). Add `recentPassword: true` for actions that need the password re-entered, and `before: [limiter]` for a per-route rate limit. Staff routes must live under `/api/v1/admin/` and name a key from `src/common/authz/permissions.ts`. The response schema strips any field it does not list. Development API document: http://localhost:4000/api/docs/openapi.json.

## Layout

`src/config` env schema · `src/database` Drizzle client, schema index, migrator · `src/http/api.ts` route registry · `src/middleware` errors, origin check, rate limit · `src/common` audit, authz, mail, errors · `src/jobs` queue and jobs · `src/modules/auth` sessions, CSRF, passwords, MFA, rider and staff sign-in · `src/modules/admin` staff, riders, roles, audit viewer · `src/cli` console commands · `src/modules/<area>` features · `database/migrations` SQL · `tests/` API, database and job tests.

## Troubleshooting

- `Invalid environment configuration`: the message lists each missing or invalid variable.
- `permission denied for schema public` when creating tables as `mrn_app`: expected; tables are created by migrations with the owner role (Phase 4).
- npm 12 blocks dependency install scripts by default; esbuild's is not needed (its platform binary ships as a package).

## Known dependency advisory (accepted)

`drizzle-kit` (dev only) bundles an old esbuild (GHSA-67mh-4wv8-2f99, moderate) that affects esbuild's development server, which drizzle-kit never starts. Not shipped; `npm audit --omit=dev` is clean. Re-check when drizzle-kit updates.
