# Development Handoff

Last updated: 2026-11-29, session 8 (repository decision reversed: three repositories stay).

## Current State (read this first)
- **Layout: three separate repositories, no combined repository** (owner, 2026-11-29). `backend/` → Road-trip-web, `frontend/` → Road-trip-front, `admin/` → Road-trip-admin, all on `develop`, all pushed by the owner and in sync with GitHub: Road-trip-web 152c711, Road-trip-front 44fb7ab, Road-trip-admin 951e681.
- The combined repository built for R0 was **never pushed**; both local builds were deleted (nothing unique in them).
- R0 cancelled (TD-26 reversed, Q-29 updated). The migration plan and scripts remain as a record.
- The docs recording this reversal, the old-app archive (Q-20) and the env template cleanup are committed in Road-trip-web (session 8 docs commit); the owner pushes it.
- **Still outstanding:** staff MFA first-enrolment remediation (before any real staff account) and shared rate-limit counters (before multi-instance), both not implemented; S1 frontend and admin screens; WebKit, GitHub Actions and live Pwned Passwords not verified.
- Env review: every variable is read by code; in `.env.test(.example)` `RATE_LIMIT_PER_MINUTE` and `BREACHED_PASSWORD_CHECK` are commented out (the tests override both; defaults apply); `SMTP_USER`/`SMTP_PASSWORD` added commented-out to `.env(.example)` for a future mail provider. Backend check after the change: 111 tests pass.
- Old Laravel/Vue folder `/var/www/html/Road-trip`: archived to `~/archives/Road-trip-old-laravel-2026-11-29.tar.gz` (41 MB, mode 600; every file and its three git repositories verified identical, including the 2 uncommitted admin changes and the local-only root repository), then deleted (owner decision, overrides Q-20 for the local copy).
- **Note:** the three repositories are **public** on GitHub. The secret scans of all pushed history found no real secret.

## Previous session notes (session 7, before the reversal)

## Goal
Apply the owner's migration approval up to, and not past, the final review: re-fetch and compare the remotes, rehearse again with pinned source commits and without legacy branches, build `my-ride-nepal` locally, inspect it fully, and present the final report. **No commits in the existing repositories** (owner instruction this session), no GitHub repository, no push.

## Current State
**Completed and verified**
- Remotes re-fetched: no change anywhere; every local `develop` is ahead and 0 behind its remote (plan §12).
- Final rehearsal, pinned to backend 968335a, frontend 44fb7ab, admin 951e681, legacy branches excluded: verify 57/0, clean-clone app checks 0 failures; rollback re-verified (rehearsal deleted, originals' refs, status and `fsck` identical to the snapshot).
- **`/var/www/html/my-ride-nepal` built** (no remote): `develop` 5d92250 (19 commits: the 13 originals with unchanged hashes + 6 built), annotated tags `import/{backend,frontend,admin}-develop` → 968335a / 44fb7ab / 951e681; verify 57/0; clean-clone app checks: backend 111, frontend 3 + build, admin 3 + build, audit 0, E2E 9 + 9 (chromium, firefox, mobile), API types identical; `openapi.json`, both `schema.d.ts` and all source/test blobs identical to the sources; `fsck` and status clean; 338 KiB.
- Legacy branches decision recorded (TD-26, plan §3/§11/§12): not imported; they stay in the original repositories.

**No new commits in this session.** Repository states unchanged since session 6: backend `develop` 968335a (2 ahead of origin bf09f0d), frontend 44fb7ab (2 ahead of 95a9217), admin 951e681 (2 ahead of 2e24dc3). Remotes unchanged.

**Uncommitted in backend (owner said: do not commit):** `handoff.md`, `docs/architecture/REPOSITORY_MIGRATION_PLAN.md`, `docs/architecture/TECHNICAL_DECISIONS.md`, `docs/architecture/IMPLEMENTATION_ROADMAP.md`, `docs/architecture/r0-migration/` (scripts incl. new `appcheck.sh`, root templates, logs), session 6 and 7 reports. **Consequence:** none of this is in `my-ride-nepal` (it was built from committed state); its `handoff.md` is the session 4 version. One docs commit in the new repository is needed after approval (plan §11 item 8).

**Outstanding**
- Owner reviews the final report (plan §12), then creates the GitHub repository (G3) and pushes with the given commands (G5); GitHub Actions observed (G6); folder switch (G7); archive the originals later (G8).
- After the push: fresh clone of `my-ride-nepal`, full checks, CI green, docs updated; only then the S1 screens.
- Staff MFA first-enrolment remediation (mandatory before any real staff account) and shared rate-limit counters (before multi-instance): **not implemented**.
- **Not verified:** WebKit, GitHub Actions, live Pwned Passwords.

## Active Files
- `/var/www/html/my-ride-nepal/` (new local repository, not pushed)
- backend (uncommitted): `docs/architecture/{REPOSITORY_MIGRATION_PLAN.md,TECHNICAL_DECISIONS.md,IMPLEMENTATION_ROADMAP.md}`, `docs/architecture/r0-migration/`, `handoff.md`, `reports/sessions/2026-11-29-session-0{6,7}-*.html`

## Changes Made
- Scripts: legacy branches removed from `rehearse.sh`; source pins (`EXPECT_BACKEND/FRONTEND/ADMIN`) required; `verify.sh` checks that only `develop` exists and the legacy branches are still on GitHub in the originals; new `appcheck.sh` (clean-clone install/check per app, E2E, type drift, clean status).

## Database Changes
- None.

## Tests
All run on 2026-11-29 in this session: `git fetch`/`ls-remote` comparison; wrong-pin refusal; final rehearsal verify 57/0 and app checks 0 failures; rollback; actual build verify 57/0 and app checks 0 failures; blob comparisons for the API contract and application source.

## Failed Attempts
- The first app-check run of the final rehearsal failed with "Disk quota exceeded" in the scratch area (old disposable clones). It also showed that `appcheck.sh` counted an empty browser-test result and a failed `git status` as passes; both checks were hardened, the old clones deleted, and the run repeated: 0 failures.

## Known Issues
- Staff MFA trust on first use; per-process rate limits (one API instance only).
- Pushed `develop` of Road-trip-front and Road-trip-admin still does not build from a clean clone; the fix reaches GitHub only through `my-ride-nepal`.
- `my-ride-nepal` lacks this session's documentation until the docs commit there.

## Next Steps
1. **Owner:** review plan §12 (final report). **Claude waits.**
2. **Owner:** create `sanjoprajol12/my-ride-nepal` (empty, private recommended) and run the push commands in §12; never `--force`.
3. Then, with the owner's go-ahead: the docs commit in `my-ride-nepal`, fresh-clone verification, GitHub Actions observed, folder switch.
4. Only after that: S1 admin screens with the MFA enrolment remediation, then S1 frontend screens.

## Important Decisions
- Migration approved by the owner subject to final review (2026-11-29); legacy branches not imported.
- No commits in the existing repositories this session (owner instruction).
- Never `--force` or `--force-with-lease`; never rewrite published history; originals never deleted.

## Earlier sessions (summary)

Session 6 (2026-11-29, `reports/sessions/2026-11-29-session-06-migration-rehearsal.html`): commits frontend 44fb7ab, admin 951e681 (CI `MFA_ENCRYPTION_KEY`), backend 968335a (docs); three rehearsal runs (with legacy branches), 56/0.

Session 5 (2026-11-29, `reports/sessions/2026-11-29-session-05-commits-and-migration-plan.html`): local commits backend ee8e92c (S1), frontend 04d4830 and admin 669c959 (`.gitignore` fix + API client), clean-copy verified; Q-29 decided; migration plan; MFA-enrolment and rate-limit plans.

Session 4 (2026-11-29, `reports/sessions/2026-11-29-session-04-accounts-and-sign-in.html`): Phase 4 verified; S1 backend built (rider and staff authentication, MFA, sessions, CSRF, suspension, invitations, roles, audit); the web apps' `.gitignore` defect found. See `reports/sessions/` for sessions 1–3. Session 3 (2026-11-27): Phase 4 backend foundation (registry, guards, audit, OpenAPI, worker), committed and pushed by the owner on 2026-11-29 as "fixed". The repository section below is the **current** layout; the owner approved replacing it with one parent repository (Q-29, TD-26), not yet executed.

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
