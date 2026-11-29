import sys
p = sys.argv[1]
s = open(p).read()
start = s.index('- **Approved target (Q-29 / TD-26')
end = s.index('- `Road-trip-web` and `Road-trip-admin` used to hold')
s = s[:start] + """- **One repository, three independent applications** (TD-26, owner decision 2026-11-29): `backend/` (Express 5 + TS + Drizzle + PostgreSQL; owns the database: `backend/database/init.sh`, `backend/scripts/dev-infra.sh`), `frontend/` (public website, React), `admin/` (staff portal, React). Documentation, `handoff.md`, `reports/` and this file are at the root.
- Each application has its own package.json, lockfile, `.env`, `.gitignore`, tests, build and README. No root `package.json`, no workspaces, no shared package, and no application's scripts read, import, build or start another's files. The web apps reach the API only at a URL (`/api` proxy, `API_TARGET`, `E2E_API_URL`). CI (`.github/workflows/<app>.yml`) may orchestrate several folders, for example starting the API from `backend/` for the web apps' browser tests. The API contract is `backend/openapi.json`; each web app generates its own types from it.
- A commit touches one application, except an API contract change, which commits the backend change, `backend/openapi.json` and both web apps' regenerated `src/lib/api/schema.d.ts` together.
""" + s[end:]
for a, b in [
    ('- `Road-trip-web` and `Road-trip-admin` used to hold the old Laravel/Vue app.', '- The old Laravel/Vue app is kept on the `legacy/*` branches here (and in the archived Road-trip-web and Road-trip-admin repositories).'),
    ('Commit each repository separately.', 'Commit each application separately (see the API contract exception above).'),
    ('- Infrastructure (backend repository):', '- Infrastructure (in `backend/`):'),
    ('- Browser tests: in the backend repository,', '- Browser tests: in `backend/`,'),
]:
    assert a in s, a
    s = s.replace(a, b, 1)
open(p, 'w').write(s)
