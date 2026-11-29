# My Ride Nepal

A motorcycle travel planning, rider knowledge and community platform for Nepal. One repository, three
independent applications that talk only through the HTTP API (TD-26):

| Folder | Application | Run it |
|---|---|---|
| `backend/` | Express 5 API, worker, database migrations (PostgreSQL) | `cd backend && npm ci && npm run dev` |
| `frontend/` | public website (React) | `cd frontend && npm ci && npm run dev` |
| `admin/` | staff portal (React) | `cd admin && npm ci && npm run dev` |

Each application has its own `package.json`, lockfile, TypeScript configuration, `.env`, tests, build and
deployment, and its own README. There is no root `package.json` and no npm workspace; install, test and
build each one from its own folder (`npm run check` runs everything CI runs). The API contract is
`backend/openapi.json`; each web app generates its own types from it.

Documentation: `docs/` (start with `docs/architecture/IMPLEMENTATION_ROADMAP.md`), working instructions in
`CLAUDE.md`, the current state in `handoff.md`, session reports in `reports/`.

History: the three applications were separate repositories (Road-trip-web, Road-trip-front, Road-trip-admin)
until R0. Their commits are unchanged here; each was moved into its folder by one commit, so use
`git log --follow -- <path>` to see a file's history from before the move (GitHub's file view stops at the
move). `import/<app>-develop` tags mark the last commit before the import; `legacy/*` branches keep the
old Laravel/Vue code for reference only.
