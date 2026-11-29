# Repository Migration Plan: three repositories → one parent repository

Status (2026-11-29): **migration approved by the owner subject to final review; the parent repository is built locally and verified (§12); the GitHub repository is not created and nothing is pushed.** Name: `my-ride-nepal`. **Legacy branches are not imported** (owner decision; §3). Decision Q-29 / TD-26: one parent Git repository holding three independent applications. Nothing in this plan has been executed. No repository is created, deleted or archived, no remote is changed, and nothing is pushed or force-pushed until the owner approves this plan and each gate below.

## 1. Starting point (read-only inventory, 2026-11-29)

| Repository | Local folder | Branches on GitHub (tip) | Local `develop` | Tags | Other refs |
|---|---|---|---|---|---|
| `Road-trip-web` | `backend/` | `develop` bf09f0d (3 commits), `main` 8f2638b (Laravel, 9), `laravel-develop-2026-11-27` c84ae88 (Laravel, 9); default branch `main` | 968335a (5 commits, 2 not pushed: S1, docs) | none | `refs/pull/1…5` (GitHub-managed) |
| `Road-trip-front` | `frontend/` | `develop` 95a9217 (2) | 44fb7ab (4, 2 not pushed) | none | none |
| `Road-trip-admin` | `admin/` | `develop` 2e24dc3 (2), `main` f4a5bf0 (Laravel/Vue, 8), `laravel-develop-2026-11-27` 4fcd155 (7); default branch `main` | 951e681 (4, 2 not pushed) | none | `refs/pull/1…2` (GitHub-managed) |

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
| *(not imported)* | `main` and `laravel-develop-2026-11-27` of `Road-trip-web` and `Road-trip-admin` | **owner decision 2026-11-29:** the old Laravel/Vue branches stay only in the original repositories, histories unchanged; those repositories stay as read-only references and are archived only after the new repository is verified (G8). The rehearsals of §10 imported them as `legacy/*`; the final rehearsal and the actual build do not |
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
| G5 | Push: `develop` and the three `import/*` tags to the new, empty repository. Plain pushes; never `--force` or `--force-with-lease` | owner | yes (new repository only) |
| G6 | Observe the three GitHub Actions workflows; fix forward with ordinary commits | Claude + owner | new repository only |
| G7 | Switch work to the new folder: rename `/var/www/html/Road-trip-node` to `Road-trip-node.pre-migration-2026-11-29` (kept as the local backup) and point the editor at the new folder | owner | local only |
| G8 | Later and optional: mark the three old repositories **archived** (read-only) on GitHub, after the owner is satisfied. Never delete them | owner | yes (old repositories become read-only) |

The commits that are not pushed yet (backend ee8e92c and 968335a, frontend 04d4830 and 44fb7ab, admin 669c959 and 951e681) go into the parent repository through the import itself. They do not need pushing to the old repositories first, and the old repositories stay exactly as they are on GitHub today.

## 5. Procedure (used for the rehearsal at G2 and the real build at G4)

All commands run in a new, empty folder `$P`; the three local repositories are only **cloned from**, never modified.

```bash
# 1. Fresh clones (all branches) of the three local repositories, which include the unpushed S1 commits
git clone --no-local /var/www/html/Road-trip-node/backend  $W/web
git clone --no-local /var/www/html/Road-trip-node/frontend $W/front
git clone --no-local /var/www/html/Road-trip-node/admin    $W/admin
#    (legacy branches are not imported: owner decision 2026-11-29)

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

The exact, tested scripts are in `r0-migration/`: `rehearse.sh <source folder> <empty work folder>` builds the repository (steps 1–5 plus step 4b, a separate layout clean-up commit added during the rehearsal), and `verify.sh` runs the §6 checks. The real build at G4 runs the same scripts.

## 6. Verification (all must pass before G5)

| Check | How | Pass when |
|---|---|---|
| Original commits unchanged | `git merge-base --is-ancestor <tip> develop` for ee8e92c, 04d4830, 669c959; the four legacy branches still on GitHub in the original repositories (`ls-remote`) and absent from the new one; `git cat-file -p 8a8c7f5` still shows its trailer | every original hash is reachable and identical |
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

## 10. Rehearsal results (2026-11-29, gate G2)

*Runs 1–3, which still imported the legacy branches. Superseded by the final pinned rehearsal and the actual build in §12, which do not.*

Approved by the owner for disposable copies only. Run twice from scratch: the first run found references to the old layout that the plan had not listed, so step 4b (a separate clean-up commit) was added and the whole rehearsal was rolled back and re-run. Final run: **56 checks passed, 0 failed** (`r0-migration/rehearsal-2026-11-29-verify.log`, evidence in `rehearsal-2026-11-29-evidence.txt`).

| Owner requirement | Result |
|---|---|
| 1. All three histories preserved | every original `develop` commit present and reachable (backend 5, frontend 4, admin 4) |
| 2. Commit hashes unchanged | tip commit objects byte-identical; 8a8c7f5 unchanged with its trailer; `git log --follow backend/src/app.ts` and `git blame` reach the original commits |
| 3. Branches and legacy refs | `legacy/web/main` 8f2638b, `legacy/web/laravel-develop-2026-11-27` c84ae88, `legacy/admin/main` f4a5bf0, `legacy/admin/laravel-develop-2026-11-27` 4fcd155; no tags existed to carry over |
| 4. Import-point tags | annotated `import/backend-develop` → 968335a, `import/frontend-develop` → 44fb7ab, `import/admin-develop` → 951e681 |
| 5. Directory structure | root: `.github/ .gitignore CLAUDE.md README.md admin/ backend/ docs/ frontend/ handoff.md reports/`; every application blob identical to its repository; after the import only the 16 planned files change |
| 6. Independent install, test, build | in a clean clone, each folder alone: backend 111 tests, frontend 3 + build, admin 3 + build, production audit 0; E2E from that clone (API started from its `backend/`): frontend 9, admin 9 on chromium, firefox, mobile; the workflows' type-drift step passes in both |
| 7. API clients present | `src/lib/api/client.ts` and `schema.d.ts` tracked in both web apps |
| 8. No secrets or unwanted content | no `.env` file in any commit of any branch; no real secret value or key pattern in the whole history; no build or test output; root holds only planned entries |
| 9. Git status clean | clean after the build, and still clean in the clone after installs, builds and tests |
| 10. Rollback | the first rehearsal was deleted; afterwards every ref and the working-tree status of the three originals matched the pre-rehearsal snapshot and `git fsck --full` passed. Remotes unchanged throughout |

**Limitations found**
- The rehearsal's own commits (3 moves, 2 merges, root, clean-up) get new hashes on every run, because they carry the run's timestamp. Only the original commits are guaranteed identical; the G4 build creates its own seven.
- The legacy branches were taken from the originals' remote-tracking refs (fetched from GitHub earlier on 2026-11-29). At G4, fetch first and compare with `git ls-remote` before building.
- The root workflows were checked by YAML parsing and by running their steps by hand (checks, API start, type drift, browser tests); GitHub Actions itself cannot run here. **Not verified until the first push (G6).**
- WebKit was not run (system libraries need the owner's `sudo`).
- The legacy branches bring the old Laravel/Vue history (20 commits; the whole rehearsal pack is 3.5 MiB) into the new repository, as the owner asked to preserve branches. They are scanned clean of `.env` files and secrets. Leaving them only in the archived repositories instead is possible: owner's choice at G4.
- The `CLAUDE.md` rewrite is anchored on today's text; if it changes before G4, the script stops with an error instead of guessing.

## 11. Final migration checklist (each line needs the owner's approval where marked)

1. [x] **Owner** approved the actual migration subject to final review (2026-11-29).
2. [x] Legacy branches: **not imported**; they stay in the original repositories (owner, 2026-11-29).
3. [ ] **Owner** creates the empty GitHub repository `my-ride-nepal` (no README, licence or `.gitignore`), and says whether it is private (G3).
4. [x] `git fetch` in all three local repositories; `git ls-remote` matches the §1 table: no remote change (2026-11-29).
5. [x] Nothing committed in the originals during the build; ref and status snapshot taken.
6. [x] Final pinned rehearsal, then the actual build with `EXPECT_*` pins: `verify.sh` 57 passed, 0 failed, both.
7. [x] `appcheck.sh` on a clean clone, both: 0 failures.
8. [ ] Bring this session's documentation (plan §10–12, scripts, logs, TD-26 legacy decision, roadmap, handoff, session 6 and 7 reports) into `my-ride-nepal` with one docs commit: **needs the owner's go-ahead** (the owner asked for no commits in this session). Until then the new repository's `handoff.md` is the session 4 version.
9. [ ] **Owner** creates the repository (G3) and pushes with the exact commands in §12 (no `--force`, no `--force-with-lease`).
10. [ ] The three GitHub Actions workflows run green (G6); WebKit once its libraries are installed.
11. [ ] **Owner** renames `/var/www/html/Road-trip-node` to `Road-trip-node.pre-migration-2026-11-29` and works from the new folder (G7).
12. [ ] Later, optional: **owner** archives (never deletes) Road-trip-web, Road-trip-front and Road-trip-admin (G8).

## 12. Final migration report (2026-11-29): built locally, not pushed

**Pre-build gates.** `git fetch --prune` of all three repositories changed no remote-tracking ref; `git ls-remote` matches §1 exactly (Road-trip-web `develop` bf09f0d, `main` 8f2638b, `laravel-develop-2026-11-27` c84ae88; Road-trip-front `develop` 95a9217; Road-trip-admin `develop` 2e24dc3, `main` f4a5bf0, `laravel-develop-2026-11-27` 4fcd155; no tags). Every local `develop` is ahead of its remote and 0 behind, so no remote work exists that the migration could overwrite. The build refuses to run unless each source `develop` equals its pin (tested with a wrong pin: it stopped).

**Final rehearsal** (pinned, without legacy branches): `verify.sh` 57 passed / 0 failed; `appcheck.sh` 0 failures; then deleted and the originals' refs, status and `fsck` re-checked (rollback verified a second time). Logs: `r0-migration/2026-11-29-final-rehearsal-*.log`.

**Actual build** at `/var/www/html/my-ride-nepal` (no remote), same scripts and pins: `verify.sh` 57/0; `appcheck.sh` on a clean clone 0 failures; `fsck --full` clean; `git status` clean. Logs and evidence: `r0-migration/2026-11-29-actual-build-*`.

| Source | Source commit | In `my-ride-nepal` |
|---|---|---|
| Road-trip-web `develop` | 968335a (5 commits) | identical hashes; first-parent line of `develop`; moved by 9287001 |
| Road-trip-front `develop` | 44fb7ab (4 commits) | identical hashes; moved by 6f7c6ad, merged by 7f10bd0 |
| Road-trip-admin `develop` | 951e681 (4 commits, incl. 8a8c7f5 with its trailer) | identical hashes; moved by a273d35, merged by 7ccdca9 |
| — | root files, clean-up | ee0c85b, 5d92250 (= `develop` tip) |

| Destination ref | Points to |
|---|---|
| `refs/heads/develop` | 5d92250 (19 commits = 13 original + 6 created by the build) |
| `refs/tags/import/backend-develop` (annotated) | 968335a |
| `refs/tags/import/frontend-develop` (annotated) | 44fb7ab |
| `refs/tags/import/admin-develop` (annotated) | 951e681 |
| legacy branches | not imported; still on GitHub in the original repositories (checked with `ls-remote`) |

**Behaviour and contracts unchanged:** `backend/openapi.json` and both `src/lib/api/schema.d.ts` have the same blob hashes as in the source repositories; all `src/`, `tests/`, `database/` and `e2e/` blobs are identical; after the import only 13 paths change (3 workflows moved to the root, root `.gitignore`, `README.md`, `CLAUDE.md`, the web apps' obsolete `/api/` ignore line, three README lines, `docs/README.md`, one SYSTEM_ARCHITECTURE sentence). Pack size 338 KiB.

**Build and test results (clean clone, each folder alone):** backend 111 tests, frontend 3 + build, admin 3 + build, production audit 0 each; browser tests 9 + 9 on chromium, firefox and mobile with the API started from the clone's `backend/`; API types regenerate identically. **Not verified:** WebKit; GitHub Actions (only parsed and run by hand); live Pwned Passwords.

**GitHub repository configuration (owner, at G3; recommendations):**
- Owner `sanjoprajol12`, name `my-ride-nepal`, **private** unless the owner wants it public; created **empty** (no README, licence or `.gitignore`).
- After the first push: default branch `develop`.
- Ruleset on `develop`: block force pushes and deletion; after the first green run, require the status checks `backend / check`, `frontend / check`, `frontend / e2e`, `admin / check`, `admin / e2e`. Requiring pull requests is the owner's choice (today the owner pushes directly).
- Tag ruleset for `import/*`: block updates and deletion.
- Actions: allowed; default workflow token read-only (each workflow also declares `contents: read`). No secrets needed (`BACKEND_REPO_TOKEN` is obsolete).

**Exact push commands (owner runs them; Claude never pushes):**
```bash
cd /var/www/html/my-ride-nepal
git remote add origin git@github.com:sanjoprajol12/my-ride-nepal.git
git push origin develop
git push origin import/backend-develop import/frontend-develop import/admin-develop
git ls-remote origin          # expect develop 5d92250… and the three tags
```
No `--force`, no `--force-with-lease`. The original repositories are not pushed to and keep their current GitHub state; their unpushed local commits reach GitHub only through `my-ride-nepal`.

**Rollback:**
| Point | Rollback |
|---|---|
| Now (built, not pushed) | `rm -rf /var/www/html/my-ride-nepal`. The three originals are unchanged (verified twice: refs, status, `fsck`) |
| After the GitHub repository is created, before push | delete the empty repository on GitHub (owner) and the local folder |
| After push | keep working in `/var/www/html/Road-trip-node` and the three original repositories, which were never changed; archive or delete `my-ride-nepal` on GitHub (owner). Never force-push anywhere |
| After the folder switch (G7) | rename the backup folder back |
| After archiving the originals (G8) | un-archive them (reversible); nothing is ever deleted |

