# ISSUE-001: Unresolved merge-conflict markers in `handoff.md`

- **Status:** resolved locally on 2026-12-03 under the autonomous handover. The session 21 version was preserved as history, and sessions 22–25 were reconciled into the current checkpoint. This report preserves the original findings.
- **Owner instruction:** do not overwrite or resolve `backend/handoff.md` without the owner's approval.

## What was found
`backend/handoff.md` contains three unresolved conflict blocks between `HEAD` and `ca32f52f14fa37e4c98bc73e8376fecd972ba7a7` (found by reading the file; Git was not inspected, at the owner's instruction):

| Block | Lines (at recording) | `HEAD` side | `ca32f52` side |
|---|---|---|---|
| 1 | 3–7 | "Last updated: 2026-11-30, session 21 (S1.3a implemented and tested, including the admin browser tests …)" | "Last updated: 2026-11-29, session 20 (S1.3 plan presented …)" |
| 2 | 15–23 | Repositories and Stages lines as of session 21 (S1.3a implemented, waiting for review) | The same lines as of session 20 ("S1.3 has not started") |
| 3 | 28–43 | Open items, Next, and the Session 21 entry | The session 20 versions |

It is the only file in the three repositories with conflict markers (content search on 2026-11-30).

## Impact
- `handoff.md` is the authoritative project state (CLAUDE.md). While it holds both versions, its Current State is ambiguous, and nothing from session 22 is recorded in it.
- Not recorded there yet: S1.3a closed by the owner; S1.3a-P10a (security tests, defects D-1 and D-2), P10b (D-1 fixed), P10 (closure review); the S1.3b plan approval with decisions 1–3; S1.3b-P1 (Audit log) at READY FOR OWNER VERIFICATION with its browser test waiting for CI; the owner's "no Docker" and "no Git activity by Claude" instructions; the dev database at 7 of 7 migrations.
- Also not recorded there (added 2026-12-01): the whole of S1.3b, parts P1–P10 (Audit log, Riders list and actions, Staff list, invite, status, roles and other actions, browser regression review, closure), defect D-3 (shared password-field id, fixed in P7), the review findings R-1 and R-2 (fixed in P9), and the browser suite's CI result (pending). Suggested handoff text: `reports/sessions/2026-12-01-session-22-s1-3b-p10-closure.html`.
- Until then, these are recorded in the session 22 reports: `reports/sessions/2026-11-30-session-22-s1-3a-p10a.html`, `-p10b.html`, `-p10-closure.html`, `-s1-3b-p1-audit.html` (the closure report has suggested replacement text).
- No effect on code, tests or builds (Markdown only; the backend check passes).

## Resolution (owner)
Resolve the conflict (the `HEAD` side is the newer, session 21 content). Then, with the owner's approval, Claude adds the session 22 state to the handoff and marks this issue resolved.
