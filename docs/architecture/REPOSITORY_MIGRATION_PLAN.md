# Repository Migration Plan: three repositories → one parent repository

Status: **proposed, waiting for owner approval** (2026-11-29). Decision Q-29 / TD-26: one parent Git repository holding three independent applications. Nothing in this plan has been executed. No repository is created, deleted or archived, no remote is changed, and nothing is pushed or force-pushed until the owner approves this plan and each gate below.

## 1. Starting point (read-only inventory, 2026-11-29)

| Repository | Local folder | Branches on GitHub (tip) | Local `develop` | Tags | Other refs |
|---|---|---|---|---|---|
| `Road-trip-web` | `backend/` | `develop` bf09f0d (3 commits), `main` 8f2638b (Laravel, 9), `laravel-develop-2026-11-27` c84ae88 (Laravel, 9); default branch `main` | ee8e92c (4 commits, 1 not pushed: S1) | none | `refs/pull/1…5` (GitHub-managed) |
| `Road-trip-front` | `frontend/` | `develop` 95a9217 (2) | 04d4830 (3, 1 not pushed) | none | none |
| `Road-trip-admin` | `admin/` | `develop` 2e24dc3 (2), `main` f4a5bf0 (Laravel/Vue, 8), `laravel-develop-2026-11-27` 4fcd155 (7); default branch `main` | 669c959 (3, 1 not pushed) | none | `refs/pull/1…2` (GitHub-managed) |

Total pack size is about 3.3 MiB. `git subtree` is available; `git filter-repo` is not installed and is **not needed** by this plan.

Local untracked files that are not in Git and must be carried over by hand: `backend/.env`, `.env.test`, `.env.e2e`, `.env.infra`, `.env.migrate`, `.env.migrate.e2e`; `frontend/.env`, `admin/.env` (if present); every `node_modules/` (rebuilt by `npm ci`, not copied). The Docker database volume belongs to the containers, not to the folder, and is unaffected.

## 2. Target layout

```
<parent repository>/
  backend/     Express API, worker, migrations, database init      own package.json, lockfile, tsconfig, .env, tests, build
  frontend/    public website (React)                              own package.json, lockfile, tsconfig, .env, tests, build
  admin/       staff portal (React)                                own package.json, lockfile, tsconfig, .env, tests, build
  docs/        architecture, API, database, design, security       (moved from backend/docs)
  reports/     session reports                                     (moved from backend/reports)
  .github/workflows/backend.yml, frontend.yml, admin.yml           one workflow per application, path-filtered
  CLAUDE.md    working instructions (merged from backend/CLAUDE.md and the current root pointer)
  handoff.md   (moved from backend/)
  README.md    what the three applications are and how to run each
  .gitignore   only repository-wide entries (.impeccable/, OS files); each app keeps its own .gitignore
```

**Independence rules that stay:** no root `package.json`, no npm workspaces, no shared package, no import, build or start of one application from another's files. Each application installs, tests, builds and deploys alone from its own folder. They communicate only through the documented HTTP API (OpenAPI). What changes: the CI of the web apps starts the API from `backend/` in the **same checkout** instead of checking out a second repository, and generates its types from `backend/openapi.json` (an orchestration step in CI, never a path inside an application's own scripts). `BACKEND_REPO_TOKEN` is no longer needed.

## 3. Recommended approach: a new parent repository, "move then merge" (no history rewrite)

### Why this approach

| Option | History | Rollback | Verdict |
|---|---|---|---|
| **A. New parent repository; each history moved into its folder by one ordinary commit, then merged** | every existing commit kept **byte for byte, same hashes** (including admin 8a8c7f5 with its trailer, as the owner decided); `git log --follow` and `git blame` follow files through the move | the three old repositories are never touched; stop using the new one | **recommended** |
| B. `git filter-repo --to-subdirectory-filter` per repository, then merge | rewritten: every commit gets a new hash (a mapping file links old to new) | same as A | rejected: rewrites history, needs a new tool, breaks every hash quoted in the docs and reports |
| C. Use `Road-trip-web` as the parent (fast-forward on its `develop`) | same as A for the backend | going back would need a force-push on a published branch | rejected: weakest rollback; mixes the Laravel `main` with the platform's default branch |

### Branches and tags in the parent repository

| Parent ref | From | Notes |
|---|---|---|
| `develop` | the merge of the three moved `develop` histories | the platform's working branch; its ancestors are the original commits, unchanged |
| `legacy/web/main`, `legacy/web/laravel-develop-2026-11-27` | `Road-trip-web` | old Laravel code, pushed unchanged (reference only, Q-20) |
| `legacy/admin/main`, `legacy/admin/laravel-develop-2026-11-27` | `Road-trip-admin` | old admin code, unchanged |
| tag `import/backend-develop`, `import/frontend-develop`, `import/admin-develop` | the last original commit of each `develop` | annotated tags marking where each repository was imported, so `git log import/backend-develop` shows the pre-migration history exactly as it was |
| `main` | created only at the first release, from `develop` | until then the default branch is `develop` |

No tags exist today, so none need carrying over; any created before the migration are imported as `<app>/<tag>`. GitHub's `refs/pull/*` cannot be pushed to another repository: pull-request history stays in the old repositories, which are kept (archived, never deleted).

## 4. Steps and approval gates

Each gate needs the owner's explicit approval in that session. Claude never pushes (owner rule); the owner runs every push, with the exact commands given at that gate.

| Gate | Step | Who | Changes anything outside a scratch folder? |
|---|---|---|---|
| G1 | Approve this plan; choose the parent repository's name (owner choice 2026-11-29: `my-ride-nepal`; not created yet) and visibility | owner | no |
| G2 | **Rehearsal** in a scratch folder from fresh clones (section 5), with the full verification (section 6); report the result | Claude | no |
| G3 | Create the empty GitHub repository (no README, no licence, so nothing conflicts) | owner | yes (new, empty repository) |
| G4 | Build the real parent repository in a **new** local folder (for example `/var/www/html/my-ride-nepal`), copy the untracked `.env*` files, `npm ci` in each app, run every check and the E2E suite | Claude | new local folder only |
| G5 | Push: `develop`, the four `legacy/*` branches and the three `import/*` tags to the new, empty repository. Plain pushes, no force | owner | yes (new repository only) |
| G6 | Observe the three GitHub Actions workflows; fix forward with ordinary commits | Claude + owner | new repository only |
| G7 | Switch work to the new folder: rename `/var/www/html/Road-trip-node` to `Road-trip-node.pre-migration-2026-11-29` (kept as the local backup) and point the editor at the new folder | owner | local only |
| G8 | Later and optional: mark the three old repositories **archived** (read-only) on GitHub, after the owner is satisfied. Never delete them | owner | yes (old repositories become read-only) |

The S1 commits that are not pushed yet (backend ee8e92c, frontend 04d4830, admin 669c959) go into the parent repository through the import itself. They do not need pushing to the old repositories first, and the old repositories stay exactly as they are on GitHub today.

## 5. Procedure (used for the rehearsal at G2 and the real build at G4)

All commands run in a new, empty folder `$P`; the three local repositories are only **cloned from**, never modified.

```bash
# 1. Fresh clones (all branches) of the three local repositories, which include the unpushed S1 commits
git clone --no-local /var/www/html/Road-trip-node/backend  $W/web
git clone --no-local /var/www/html/Road-trip-node/frontend $W/front
git clone --no-local /var/www/html/Road-trip-node/admin    $W/admin
#    and fetch the legacy branches from GitHub into $W/web and $W/admin (read-only fetch)

# 2. In each clone, on a new local branch, one ordinary commit that moves everything into its folder
#    backend: application files → backend/, docs/ reports/ handoff.md → repository root
#    frontend → frontend/, admin → admin/          (git mv; the original commits stay unchanged as parents)

# 3. In $P: git init -b develop; fetch the three move branches; merge them with --allow-unrelated-histories
#    (three histories, three folders, so no path can collide)

# 4. One commit for repository-wide files: root CLAUDE.md, README.md, .gitignore, the three workflows
#    under .github/workflows/ (path filters, working-directory per app), and removal of the per-app
#    ci.yml files that GitHub no longer runs from subfolders

# 5. Legacy branches and import tags (section 3)
```

The exact command script is written and run during the rehearsal (G2), and attached to that session's report, so the real build at G4 runs the same, already-tested script.

## 6. Verification (all must pass before G5)

| Check | How | Pass when |
|---|---|---|
| Original commits unchanged | `git merge-base --is-ancestor <tip> develop` for ee8e92c, 04d4830, 669c959; same for the four legacy tips against their `legacy/*` branch; `git cat-file -p 8a8c7f5` still shows its trailer | every original hash is reachable and identical |
| Content unchanged | for each app, compare `git ls-tree -r` of its original tip with the app folder of the new `develop` (blob hashes, with the docs moved to the root) | identical except the documented moves and the new root files |
| Commit counts | `git rev-list --count develop` | 4 + 3 + 3 originals + 3 moves + the merge and root commits |
| Repository integrity | `git fsck --full` | no errors |
| History is usable | `git log --follow -- backend/src/app.ts`, `git blame frontend/src/main.tsx` | reach the original commits |
| Each app still independent | in each folder alone: `npm ci && npm run check` | all pass |
| End to end | backend `npm run build && npm run start:e2e`; frontend and admin `npm run test:e2e` | chromium, firefox, mobile pass (WebKit only once its system libraries are installed) |
| Clean clone | clone the new repository into a scratch folder and run every check | all pass |
| Nothing secret | the secret scan used for the S1 commits, over the whole new history | no real secret value, no `.env` file |
| CI (after G5) | GitHub Actions runs of the three workflows | green; until observed, recorded as **not verified** |

## 7. Rollback

| Point reached | Rollback |
|---|---|
| Before G3 | delete the scratch folder; nothing else exists |
| After G3/G4 (not pushed) | delete the new local folder; delete the empty GitHub repository if wanted (owner). The old repositories and the current folder were never changed |
| After G5 (pushed to the new repository) | keep working in `/var/www/html/Road-trip-node` and the three old repositories, which are unchanged. The new repository can be archived or deleted by the owner. No force-push anywhere |
| After G7 (folder switched) | rename the backup folder back to `/var/www/html/Road-trip-node`; its `.env` files and repositories are intact |
| After G8 (old repositories archived) | un-archive them on GitHub (archiving is reversible); nothing was deleted |

The one-way door is deleting an old repository, which this plan never does.

## 8. Documentation and instructions after the migration

Updated in the G4 root commit: root `CLAUDE.md` (layout, commands from the root, "commit per application folder" replaced by "one commit may touch one application; cross-application changes only for API contract updates, with the OpenAPI document and both generated type files in the same commit"), README, TD-01/TD-26 (status: executed), roadmap R0 (done), SYSTEM_ARCHITECTURE §3 and §8, the handoff and a session report. Memory notes are updated to the new folder.

## 9. Risks

| Risk | Mitigation |
|---|---|
| A local untracked file (`.env*`) is forgotten | G4 lists and copies them explicitly; the old folder is kept as a backup (G7) |
| CI path filters skip a needed run | each workflow also runs on changes to its own workflow file; the web apps' workflows also run when `backend/openapi.json` changes |
| Path-based tools still point at `backend/docs/…` | the G4 commit updates every reference (checked with a search for `backend/docs`, `backend/handoff`, `backend/reports`) |
| History looks different in GitHub's file view | GitHub's history view stops at the move commit for a file; `git log --follow` locally shows the full history. Documented in the README |
