# ISSUE-002: Critical advisory in `cross-spawn` (development tooling, all three repositories)

- **Status:** open, waiting for the owner's decision. Recorded 2026-12-03 (session 23, S1.4-P1).
- **Advisory:** GHSA-ghv9-86vm-4v8m, `cross-spawn` 7.0.0–7.0.6: command injection on Windows when spawning batch files. Severity: critical.

## Where
| Repository | Path | Full `npm audit` |
|---|---|---|
| backend | `eslint@10.15.0 → cross-spawn@7.0.6` | 5 (4 moderate, 1 critical) |
| frontend | `eslint@10.15.0 → cross-spawn@7.0.6` | 1 critical |
| admin | `eslint@10.15.0 → cross-spawn@7.0.6` | 1 critical |

- Development only: the linter. Nothing reaches a production bundle or the API; `npm audit --omit=dev` (used by every `npm run check` and CI) reports 0 vulnerabilities in all three.
- Not introduced by S1.4-P1: the same entry exists in the admin and backend, which P1 did not change.
- The four moderate backend advisories were not examined in detail in this session.

## Risk
Exploitable when a tool spawns a Windows batch file with attacker-controlled arguments. On the developer's Windows machine the linter runs on the project's own files; the exposure is low but real on Windows.

## Proposed resolution (needs approval: changes the lockfiles of all three repositories)
Update `cross-spawn` to a fixed version (≥ 7.0.7, or as the advisory states) through `npm audit fix` or an `overrides` entry, in each repository; run `npm run check` in each; record it in TECHNICAL_DECISIONS (TD-24). Review the backend's moderate advisories at the same time.
