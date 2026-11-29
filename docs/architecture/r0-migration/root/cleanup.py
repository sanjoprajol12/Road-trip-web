# Layout clean-up after the import: wording and paths that described three repositories.
import re, sys
root = sys.argv[1]

def edit(path, pairs):
    p = f'{root}/{path}'
    s = open(p).read()
    for a, b in pairs:
        assert a in s, f'{path}: {a[:60]}'
        s = s.replace(a, b, 1)
    open(p, 'w').write(s)

s = open(f'{root}/docs/README.md').read()
start = s.index('**Status:**')
end = s.index('## Documentation')
s = s[:start] + """**Status:** see `../handoff.md` and the roadmap (`architecture/IMPLEMENTATION_ROADMAP.md`).

## One repository, three independent applications

The platform is one Git repository (TD-26) holding three **independent applications** that talk **only through the HTTP API**. Each has its own dependencies, lockfile, `.env`, `.gitignore`, tests, build, CI workflow (`.github/workflows/<app>.yml`) and deployment, and its own README with setup steps. There is no root `package.json` and no npm workspace.

| Folder | Application | Stack | Dev URL |
|---|---|---|---|
| `backend/` | API, worker, database | Node 24, Express 5, TypeScript, Drizzle ORM, PostgreSQL 18 (owns the database and its local Docker setup) | http://localhost:4000 |
| `frontend/` | public website | React 19, Vite 8, TypeScript, Tailwind 4 | http://localhost:5273 |
| `admin/` | staff portal | React 19, Vite 8, TypeScript, Tailwind 4 | http://localhost:5274 |

The web apps reach the API through `/api` on their own origin: the Vite proxy in development, and a host rewrite in production. In each folder, `npm run check` runs what its CI runs. The web apps' CI also starts the API from `backend/` and runs their browser tests against it over HTTP.

""" + s[end:]
s = s.replace('- Session state: `../handoff.md` · session reports: `../reports/sessions/`', '- Session state: `../handoff.md` · session reports: `../reports/sessions/` · working instructions: `../CLAUDE.md`')
open(f'{root}/docs/README.md', 'w').write(s)

edit('backend/README.md', [
    ('Design: `docs/architecture/SYSTEM_ARCHITECTURE.md` §4, `docs/api/API_DESIGN.md`. **This repository also holds the project documentation** (`docs/`, `handoff.md`, `reports/`, `CLAUDE.md`) for all three repositories.',
     'Design: `../docs/architecture/SYSTEM_ARCHITECTURE.md` §4, `../docs/api/API_DESIGN.md`. The project documentation (`docs/`, `handoff.md`, `reports/`, `CLAUDE.md`) is at the repository root.'),
])
old_link = '(https://github.com/sanjoprajol12/Road-trip-web/tree/develop/docs/design/DESIGN_SYSTEM.md)'
for app in ('frontend', 'admin'):
    edit(f'{app}/README.md', [(old_link + ' in the backend repository', '(../docs/design/DESIGN_SYSTEM.md)')])
edit('docs/architecture/SYSTEM_ARCHITECTURE.md', [(
    "Today they are three separate Git repositories. The owner approved moving them into **one parent Git repository** (TD-26, 2026-11-29) as `backend/`, `frontend/` and `admin/`; the migration (`REPOSITORY_MIGRATION_PLAN.md`) is **not executed yet**. In either layout there is no root `package.json`, no workspace and no shared package: three independent applications.",
    "They live in **one Git repository** (TD-26) as `backend/`, `frontend/` and `admin/`, moved there from three separate repositories with their histories unchanged (`REPOSITORY_MIGRATION_PLAN.md`). There is no root `package.json`, no workspace and no shared package: three independent applications.")])
for app in ('frontend', 'admin'):
    edit(f'{app}/.gitignore', [('# CI checks out the backend repository here. Anchored: src/lib/api/ is source code.\n/api/\n', '')])
