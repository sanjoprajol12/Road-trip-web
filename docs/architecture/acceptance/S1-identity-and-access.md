# S1 Identity and Access: Acceptance Criteria

Status (2026-11-29): S1 backend authentication **built and tested** (session 4). The owner approved the order of the five steps and decisions D1–D6 in session 9. **S1.1 and S1.2 are done**: every criterion below has a passing named test; committed and pushed by the owner in 212837b, 2026-11-29 (S1.2 hardening in b5f88c4). **S1.2b, S1.3, S1.4 and S1.5 are planned** and are refined and presented for approval when each one starts. A criterion counts as met only with evidence: a named test that ran and passed, or a recorded browser or manual check.

Common to every step: `npm run check` passes in each repository the step touches. The OpenAPI document is regenerated, and both web apps' types are regenerated with no unexpected difference. Every new route is classified in the registry, and the inventory's Impl and Test columns are filled. The handoff and the session report are updated.

**Scope rules (owner, 2026-11-29):** out of S1: rider deactivation, a rider detail page and admin-sent rider password resets (D4); the staff ↔ rider account link moved to S3 (D5). Shared rate-limit storage is the separate stage R1 after S1 (D6); until then the API runs as one instance only. No real staff account is created until S1.1 is implemented and verified.

## S1.1 Staff MFA first enrolment (backend)

Design: `docs/security/STAFF_MFA_ENROLMENT_REMEDIATION.md`. Each criterion names the test that proves it (all in `tests/auth-staff.test.ts` unless noted).

| # | Criterion | Evidence |
|---|---|---|
| A1 | A password sign-in by an active, never-enrolled account answers **403 `mfa_enrolment_required`**, sets no cookie, creates **no** `staff_sessions` row, and records `login_events` outcome `enrolment_required` | "A1: refuses password-only sign-in before enrolment, with no session" |
| A2 | `/mfa/setup` and `/mfa/enable` answer 401 to a guest and **403 `enrolment_session_required`** to a sign-in session; only an enrolment session gets 200 | "A2/A3: accepts enrolment only in an enrolment session, which reaches nothing else" |
| A3 | An enrolment session gets 401 `mfa_required` on every permission route (sampled: staff list, audit log, invitations) and on confirm-password and password change; it may read the session state, run setup and enable, and log out | "A2/A3: …" (same test) |
| A4 | Invitation acceptance returns **201 with an enrolment session** (cookie set, `mfa: 'enroll'`, CSRF token). Enabling MFA replaces it with a full session: **new session id, new CSRF token, the enrolment session row deleted, the old cookie refused** (401 on a permission route, guest state on `/admin/auth/session`), and the new session's absolute expiry is **8 h ± 5 s** after enabling (idle 15 min). The invitation cannot be accepted twice | "A4: invitation leads straight into enrolment, and enabling replaces the session"; "invites with a recent password, accepts once, and grants the invited roles" |
| A5 | Enrolment credentials are 32 bytes from the operating system's secure random source (256 bits) and stored **only as SHA-256**: the plaintext appears in no `staff_tokens` column, no audit row and no captured log line | "A5: stores enrolment credentials as SHA-256 of 32 random bytes only"; no audit row or log line: "A13/A14" |
| A6 | A credential is bound to one account and one purpose: it enrols only that account; it is refused at password reset, and a reset token is refused at enrolment; a credential for an already-enrolled or inactive account is refused | "A6: binds enrolment credentials to the account and purpose" |
| A7 | The server enforces **15 minutes** (`expires_at` within 15 min ± 5 s of issue; refused once past) | "A7: expires enrolment credentials after 15 minutes" |
| A8 | Consumption is **atomic and single use** | "A8: uses an enrolment credential once" |
| A8b | **Simultaneous enrolment starts:** 5 concurrent starts with one link give exactly one 200; afterwards the database holds exactly one enrolment session for the account and the link row is used | "A8b concurrency: simultaneous enrolment starts give exactly one session" |
| A8c | **MFA reset during enrolment:** an enrolment session is open (after setup) when an administrator resets; afterwards that session row is gone, setup and enable with the old cookie fail, the old link is refused, and only the new emailed link works | "A8c concurrency: an MFA reset during enrolment ends it; only the new link works" |
| A8d | **Enrolment start racing an MFA reset:** run together (repeated 5 times); afterwards no session exists that was created from the old link, the old link is unusable, and exactly one unused enrolment link (the reset's) remains | "A8d concurrency: an enrolment start racing an MFA reset never leaves the old link usable" (5 races) and "A8d concurrency (reset wins): an enrolment start blocked behind a reset fails" (the reset-first order, forced with a held lock) |
| A8e | **MFA enable racing an MFA reset:** run together (repeated 5 times); afterwards either enable failed or the reset cleared the authenticator it set; in every case `mfa_enrolled_at` is null, no MFA-verified session exists for the account, the enrolled secret's codes are refused, and the reset's link is the only usable one | "A8e concurrency: MFA enable racing a reset never leaves an authenticator or verified session" (5 races) and "A8e concurrency (reset wins): MFA enable blocked behind a reset fails and enrols nothing" |
| A8f | **Account-row locking:** issuing or replacing a link, starting enrolment, setup, enable and administrator or console reset each lock the `staff_accounts` row (`SELECT … FOR UPDATE`) first in their transaction; enable re-checks after the lock that its own session still exists | code review (session 9 report) + the two "reset wins" tests, which fail when the lock is removed (checked) |
| A9 | Issuing a new credential **voids older unused ones and ends open enrolment sessions** of that account | "A9: a new enrolment link voids the old one and ends its enrolment session" |
| A10 | An enrolment session lives at most **15 minutes** and does not slide; the database refuses an enrolment session marked MFA-verified (CHECK) | "A10: keeps enrolment sessions short and unverifiable" (includes the CHECK) |
| A11 | Administrator MFA reset (`users.manage_staff` + recent password, never yourself) clears the authenticator and recovery codes, ends every session of the person, and **emails an enrolment link** to them; the old authenticator's codes stop working; the link enrols them | "A11: administrator MFA reset emails a set-up link; the old authenticator stops working"; "lets an administrator clear a lost authenticator; the person enrols again" |
| A12 | Console: `staff create` prints a one-time link; `staff enrolment-link` issues a new one (refused for an enrolled account); `staff reset-mfa` clears and prints a link. The link enrols the **first administrator end to end** (password + TOTP sign-in works afterwards) | "A12: the console link enrols the first administrator end to end" + the CLI run on `myridenepal_test` (session 9 report) |
| A13 | Audit entries: `staff.invitation_accepted`, `staff.mfa_enrolment_link_issued` (with channel `email` or `console`), `staff.mfa_enrolled`, `staff.mfa_reset`; `login_events`: `enrolment_required`, `mfa_success`, `mfa_failed` | "A13/A14: audits each step and keeps every secret out of audit rows and logs" |
| A14 | **No secret in audit data or logs:** no credential, TOTP secret, `otpauth` URI, TOTP code or recovery code appears in any audit row of the account; the logger's redaction covers `*.token` and `*.secret`, and request bodies are not logged | "A13/A14: …" (logs captured at `trace`) + review of `src/logger.ts` |
| A15 | Rate limits: enrolment start and invitation acceptance are limited per IP with their own **30 per 10 minutes** each (owner, 2026-11-29, replacing the recovery limit of 5 that blocked a sixth person behind one IP); enable is limited per session (code limit); sign-in, forgot and reset keep their limits. All are per-process until R1 | "A15: rate-limits enrolment starts"; "one-time-link rate limit (staff set-up links and invitations)" (8 people from one IP, 31st refused, separate counters, other limits unchanged) + existing limit tests |
| A15b | **A refused (429) link is never consumed:** a valid set-up link or invitation refused by the rate limit stays unused (no session, no account, no audit entry) and works once when the window allows another request | "never consumes a valid link that is refused with 429; it works once the window allows it again" |
| A14b | **Emailed links are not stored readable:** queued email jobs hold only AES-256-GCM ciphertext (key derived from `MFA_ENCRYPTION_KEY`); wrong key, altered or malformed jobs fail without revealing content; a failed send stores only code, SMTP status and stage (no recipient, reply or text); older plain jobs are delivered and sealed or deleted at worker start-up and every 10 minutes; encrypted values are parsed strictly (three canonical segments, 12-byte IV, 16-byte tag) | `tests/jobs.test.ts`; `tests/auth-units.test.ts`; worker run on `myridenepal_e2e` (session 13); stored values re-opened (session 15) |
| A16 | Recovery codes: 10 returned **once**, only in the enable response; stored only as SHA-256; no route returns them again | "A16: shows recovery codes once and stores only their hashes" |
| A17 | Migration 0006 applies cleanly to `_test` and `_e2e` as `mrn_owner`; `mrn_app` keeps DML only; its SQL was reviewed; the release note lists never-enrolled accounts (none exist on 2026-11-29: dev 0, e2e 0) | "A17: migration 0006 added the enrolment constraints" + `db:migrate:e2e` output + `tests/database.test.ts` |
| A18 | Every existing test still passes after adapting the staff sign-in helper to the new flow; no test was deleted without a replacement that proves the same rule | full suite 132 passed (111 before + 21 new); 4 existing tests adapted, none removed (session 9 report) |

Done when A1–A18, A8b–A8f, A14b and A15b have evidence, `ACCOUNT_AND_SESSION_POLICY.md` §5 and the remediation document say "implemented", and the trust-on-first-use limitation is removed from the handoff's outstanding list.

## S1.2 Admin portal: staff enrolment, invitation, sign-in and sign-out

Status: **done**: implemented in session 11, committed and pushed by the owner in admin 8146a21 (with backend 212837b), 2026-11-29. Scope per owner decision C1: set-up link, invitation acceptance, sign-in, sign-out and route guards. Evidence: `admin/e2e/staff-auth.spec.ts` (E2E), the admin component tests, session 11 report.

| # | Criterion | Evidence |
|---|---|---|
| B1 | E2E (Chromium, Firefox, mobile): set-up link → QR + typed key → wrong code, then right code → 10 recovery codes once (download works) → portal; invitation → name + password → enrolment → portal; sign-in with a code; sign-in with a recovery code; sign-out | "set-up link: …", "invitation: …", "sign-in with a code and with a recovery code; sign-out; the guard" |
| B2 | A password-only sign-in of a never-enrolled account shows "ask an administrator for a new set-up link"; no cookie, no portal | "sign-in: a password alone never signs in a never-enrolled account"; `SignInPage.test.tsx` |
| B3 | The QR code is drawn in the browser from the `otpauth://` URI; no request leaves the portal's origin | "set-up link: …" (every request checked); `QrCode.test.tsx` |
| B5' | Route guard: no session, an MFA-pending or an enrolment session never reaches the portal (navigation only; the API refuses on its own, SA-6) | `RequireStaff.test.tsx`; E2E guard steps |
| B6 | Axe (WCAG 2.2 A/AA tags): no violations on every S1.2 screen and step, in Chromium and the mobile project (Firefox: tooling crash, see session 11); keyboard-only sign-in with focus moving to each step; no horizontal scroll at 360px. **NVDA + Firefox and VoiceOver: unverified** (neither runs on this Linux machine) | "keyboard only: …", axe calls in each E2E journey, "link pages without a link …" |
| B8 | Every UI string comes from the English catalogue `admin/src/i18n/en.ts`; API errors are shown by stable code, never by echoing input | code review; component tests |
| B9 | **Link fragment (owner):** the token is removed from the address bar before the router exists (`history.replaceState`), held only in module memory until the page takes it once, sent only in the body of one request, never in storage, caches, router state, logs, analytics, error text or any URL | `link-token.test.ts`; "set-up link: …" leak checks (URL, storages, DOM, console, every request URL and body); two deliberate breakages (fragment kept, token logged) each made the E2E fail |
| B10 | Session replacement after enabling MFA: new cookie, `mfa: verified`, the enrolment cookie refused | "set-up link: …" |
| B11 | Expired or used link, missing link, unreachable server, ended set-up session and wrong code each have their own message; React StrictMode sends the link once | `EnrolPage.test.tsx`, `AcceptInvitationPage.test.tsx`; reuse check in Chromium E2E |

**Moved (owner, 2026-11-29):** forgot/reset, password change, the idle warning (B4) and permission-filtered navigation (B5) → **S1.2b**; native `<dialog>` (B7) → **S1.3**.

## S1.2b Admin portal: own account, time limits, navigation

Status (2026-11-29, session 18): **implemented and tested locally, uncommitted, waiting for the owner's review.** Owner decisions E1–E6 (session 17). Evidence: `admin/e2e/staff-account.spec.ts`, the admin component tests, `backend/tests/auth-staff.test.ts` (S1.2b blocks), session 18 report.

| # | Criterion | Evidence |
|---|---|---|
| G1 | Forgot and reset journeys in Chromium, Firefox and mobile: the same answer for an existing and an unknown address; reset from the link; the old password refused, the new one plus the authenticator signs in; the link works once | "forgot password: …", "reset password: …"; `ForgotPasswordPage.test.tsx`, `ResetPasswordPage.test.tsx` |
| G2 | **Reset link (B9):** removed from the address bar before the router starts; in memory only until accepted or refused; never in storage, the DOM, the console or any URL; only in the body of `POST /password/reset` | "reset password: …" leak checks; removing `/reset-password` from the link paths made it fail (checked, restored); StrictMode test |
| G3 | Password change ends every other session and keeps this one (new CSRF token, read back from the server); a wrong current password shows on its field | "password change: …"; `AccountPage.test.tsx`; backend "slides the idle time … never moves the absolute time" (absolute kept across the change) |
| G4 | **Time limits (E1):** the server gives `expiresAt` (`null` without a session; idle and absolute for pending, enrolment and full sessions; idle slides only for a full session; absolute never moves); the portal compares it with the server's clock (`Date` header), warns two minutes before the idle end and five before the absolute end, never asks the server on a timer, extends only through "Stay signed in", and at the end signs out on the server and explains why | backend "session expiry times (S1.2b, E1)" (4 tests); `IdleWarning.test.tsx` (4 tests, including a server clock 10 minutes ahead); E2E "session time limit: …" (Playwright clock) |
| G5 | Navigation shows only items whose permission the person holds (administrators: all), marks the current page, and a page opened directly says which permission it needs; the API still decides (SA-6) | `nav.test.tsx`; E2E "password change: …" (items, `aria-current`) |
| G6 | Native dialog (E2, B7): modal, named and described, focus to the first action and back to the trigger, Esc only where allowed; axe clean on every S1.2b screen and the dialog (Chromium, mobile); keyboard; no horizontal scroll at 360 px; every string in the catalogue | `Dialog.test.tsx`; E2E axe and `fits` calls; Esc and focus checks in the time-limit test |
| G7 | **Reset limit (E3):** `password/reset` 30 per 10 minutes per IP with its own counter; a valid token refused with 429 stays unused and works later; forgot keeps 5 per 10 minutes per email + IP | backend "staff password reset limit (S1.2b, E3)" (2 tests) |

**Not built (E6):** a list of your own staff sessions and "sign out everywhere"; planned with S1.3 or later.

## S1.3 Admin management screens and role editing (planned)

- C1 Backend P2: `GET /admin/permissions`; create, edit and delete roles (`roles.manage` + recent password). Nobody grants a permission they lack; `admin` cannot be edited; built-in roles cannot be deleted; a role still assigned cannot be deleted (409); each action is audited. API tests for 401/403/404, privilege escalation and validation.
- C2 Screens: staff (invite, roles, status, revoke sessions, reset link, MFA reset), roles, riders (list, filter, suspend with reason, reinstate, revoke sessions), audit log; each with loading, empty, empty-after-filter, error with retry and permission-denied states.
- C3 E2E: invite, change roles, suspend and reinstate a rider, create and edit a role, the last-administrator refusal shown; confirmations name the item and the consequence.
- C4 As B6–B8. Tables stack on phones.

## S1.4 Public website: rider accounts (implemented; browser regression pending)

- D1 E2E: sign-up → confirmation from Mailpit → sign-in; resend; forgot and reset; profile save (username uniqueness error shown on the field); sessions list and "sign out other devices"; login activity.
  P6–P9 component evidence: `AccountPage.test.tsx`, `ChangePassword.test.tsx`, `RiderDevices.test.tsx` and `RiderLoginActivity.test.tsx` passed. `profile.spec.ts` and `account-security.spec.ts` were discovered in four projects; execution pending. Development reset email delivery is deferred.
- D2 Unconfirmed riders see a banner and cannot use write actions (G2); the generic sign-up answer never reveals whether an email exists.
- D3 As B6–B8.

## S1.5 Public rider profile (planned)

- E1 `GET /riders/:username` returns display name, username, home city, bio and joined month only; never the email or any field outside its schema.
- E2 Unknown, suspended and deactivated riders answer 404; tests for each.
- E3 Page `/riders/:username` with not-found and empty-bio states; as B6–B8.
