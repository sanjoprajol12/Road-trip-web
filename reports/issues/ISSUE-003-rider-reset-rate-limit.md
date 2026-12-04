# ISSUE-003 (defect D-4): rider password resets share one counter per IP

- **Status:** open, waiting for the owner's decision. Found 2026-12-03 (session 23, S1.4-P5). Backend; not changed in S1.4-P5 (a frontend part).

## What
`POST /api/v1/auth/password/reset` (riders) uses the `recovery` limiter, keyed `rider:<email>:<ip>` (`src/modules/auth/limits.ts`). The reset request carries no email (only the token and the new password), so the key becomes `rider::<ip>`: **every rider reset from one IP address shares one counter of 5 per 10 minutes.** Refused attempts count too.

## Impact
- Riders behind one address (an office, a café's Wi-Fi, a mobile carrier's shared address) compete for 5 resets every 10 minutes; the sixth person sees "Too many attempts" with a valid link.
- The same problem was fixed for staff in S1.2b (owner decision E3): the staff `password/reset` got its own counter, 30 per 10 minutes per IP, and a valid token refused with 429 stays unused.
- Browser tests: S1.4-P5 keeps to 5 rider resets per run (one per browser project, plus a reused link in Chromium only).

## Proposed fix (a small backend part, owner approval needed)
Mirror E3 for riders: a separate limiter for `password/reset`, 30 per 10 minutes per IP (`tokenLink`-style), keeping `forgot` on `recovery` (5 per 10 minutes per email + IP). Backend tests like the staff ones: more than five resets from one IP, the 31st refused, a valid token refused with 429 still usable afterwards. Document in ACCOUNT_AND_SESSION_POLICY and RATE_LIMIT_PLAN.
