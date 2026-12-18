# ISSUE-004 (defect D-5, possible): unconfirmed and suspended riders can edit their profile

- **Status:** fixed 2026-12-04 (session 24), option 1, on the owner's instruction ("fix the ISSUE-004"). Found the same day in S1.4-P6.
- **Fix:** `PATCH /me/profile` uses `rider-write`; `GET` stays `rider`. Test "lets unconfirmed and suspended riders read their profile but not change it" (it failed with the old access, checked, restored). OpenAPI regenerated (403 added); frontend and admin types regenerated (that one addition only).

## What
`PATCH /api/v1/me/profile` (`src/modules/auth/rider.routes.ts`) uses `access: 'rider'`, which needs only a signed-in rider. The `rider-write` guard (`src/http/api.ts`), which refuses riders with an unconfirmed email (`email_unconfirmed`) or a suspended account (`account_suspended`), is not applied. So an unconfirmed or suspended rider can change their display name, username, home city and bio.

## Why it may matter
- G2 says "writes need a signed-in rider with a confirmed email who is not suspended or deactivated", and the public site's banner tells unconfirmed riders they "can read but not post or change anything" (S1.4-P3). The profile is the one place where that is not true.
- The display name, username and bio become public on the rider profile page (S1.5). A suspended rider could still change what other riders see, and an unconfirmed account (possibly made with someone else's address) could claim a username.
- Other account routes (change password, sessions, login activity, resend confirmation) also use `rider`; those are about the rider's own security and should stay open to them. Only the profile publishes content.

## Options
1. **Recommended:** `rider-write` for `PATCH /me/profile` only (reading stays `rider`). Backend test: an unconfirmed rider gets 403 `email_unconfirmed`, a suspended one 403 `account_suspended`; OpenAPI regenerated (adds the 403 response); the public site already shows both messages.
2. Keep it open and change the banner text and G2 to say the profile is the exception.

The public site needs no change for option 1: a refused save shows the API's message and keeps what was typed (`AccountPage.test.tsx`).
