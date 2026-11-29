# Account and Session Policy

Status: **in force** from S1 (2026-11-29). Decided by the owner in Q-27 (passwords, sessions, MFA) and Q-17 (languages). Each rule names the code that enforces it and the test that proves it. A rule without a test is not claimed.

## 1. Passwords (riders and staff)

| Rule | Enforced in | Proved by |
|---|---|---|
| 12 to 128 characters, counted as characters (a Devanagari letter or an emoji counts once) | `src/modules/auth/password.ts` `passwordSchema` | `tests/auth-units.test.ts` "password policy"; `tests/auth-rider.test.ts` "enforces the password policy" |
| No composition rules; spaces and any Unicode allowed (passphrases); never trimmed; NFKC-normalised so the same passphrase typed on two keyboards matches | `password.ts` | `auth-units` "never trims, and normalises Unicode" |
| Paste and long generated passwords work (password managers): nothing in the API blocks them; sign-in accepts up to 512 characters so a password set under an older rule still works, and refuses anything longer before hashing | `passwordInput` | `auth-rider` "refuses oversized input before hashing" |
| Argon2id, m = 19 MiB, t = 2, p = 1 (OWASP); only the hash is stored | `hashPassword` (`@node-rs/argon2`) | `auth-units` hash prefix `$argon2id$v=19$m=19456,t=2,p=1$`; `auth-rider` "stores an Argon2id hash" |
| Breached passwords refused on sign-up, reset and change, through the Pwned Passwords range API (k-anonymity: only a 5-character SHA-1 prefix leaves the server; padding requested). It fails open after 3 s, so an outage never blocks sign-up, and logs a warning. Switched on by `BREACHED_PASSWORD_CHECK=true` (on in `.env.example`, off in tests) | `pwnedPasswordsCheck`, `acceptNewPassword` | `auth-units` "breached-password check"; `auth-rider` (refused with a field message) |
| Unknown email and wrong password give the same answer and take similar time (a dummy hash is verified) | `burnPasswordCheck`; rider and staff sign-in | `auth-rider` "gives the same 401" |

## 2. Sessions

|  | Rider | Staff |
|---|---|---|
| Cookie | `mrn_session`, `Path=/` | `mrn_staff_session`, `Path=/api/v1/admin` |
| Idle timeout | **30 minutes** (slides with activity, at most once a minute) | **15 minutes** |
| Absolute lifetime | **30 days** | **8 hours** |
| Before the second factor | — | a separate "MFA pending" session, at most 10 minutes, that only `/api/v1/admin/auth/*` accepts |
| MFA | optional (to be offered; not built yet) | **required** |

| Rule | Enforced in | Proved by |
|---|---|---|
| Server-side sessions: the cookie holds 32 random bytes, the database holds only their SHA-256 | `src/modules/auth/sessions.ts` | `auth-rider` "stores only the token hash" |
| Cookie flags: `HttpOnly`, `SameSite=Strict`, host-only (no `Domain`), `Secure` whenever `APP_URL` is HTTPS (production refuses a non-HTTPS URL except on localhost) | `cookieOptions`, `loadEnv` | `auth-rider` and `auth-staff` cookie tests |
| The audience is chosen by path: `/api/v1/admin/*` reads only the staff cookie and table, everything else only the rider ones | `sessionMiddleware` | `auth-rider` "audience separation"; `auth-staff` "never accepts a staff session on rider routes" |
| Every request checks idle expiry, absolute expiry and the account status | `sessionMiddleware` | `auth-rider` and `auth-staff` "ends after the idle timeout and the absolute lifetime"; deactivated rider test |
| Session id rotated: at every sign-in (the previous session is deleted), after the MFA step, after email confirmation (rider gains write access; the session rotated is the one making the confirmation request, when it belongs to the same rider, since the link may be opened on another device), after a password change. Rotation never extends the absolute lifetime | `createSession`, `rotateSession` | `auth-rider` "issues a new session id", email confirmation and password change tests; `auth-staff` "enrols at the first sign-in" (CSRF token changes) |
| Revocation: logout (this device); password change (every other device); password reset (every device); rider suspension (staff route); rider deactivation (the status is checked on every request, so the next request ends the session; no staff route sets it yet); staff suspension, deactivation, role change, MFA reset; "sign out other devices"; one device; staff with `users.sessions.revoke` can sign out a rider or a colleague | `revokeSessions` callers | `auth-rider` "logs out", "resets with a single-use 30-minute token, ends every session and confirms the email", "lists sessions, signs out one or all others"; `auth-staff` suspension, roles, revoke and MFA-reset tests |
| Responses are never cached (`Cache-Control: no-store`) | `sessionMiddleware` | `auth-rider` "marks every API response as not cacheable" |

## 3. CSRF

1. **Origin check** on every state-changing request: a foreign `Origin` is refused (`src/middleware/security.ts`).
2. **Synchronizer token**: a request that carries a session must send `X-CSRF-Token`. The token is an HMAC keyed by the session token, so it is bound to that session, rotates with it, needs no storage and reveals nothing about the session token. `GET /api/v1/auth/session` and `GET /api/v1/admin/auth/session` return it; sign-in and every rotation return the new one (`csrfCheck`).
3. `SameSite=Strict` cookies.

Requests without a session (sign-in, sign-up, forgot, reset, invitation acceptance) rely on 1 and on rate limits; they can do nothing that needs a session. Proved by `auth-rider` "CSRF token" and `auth-staff` "needs the CSRF token".

## 4. One-time tokens

| Token | Lifetime | Rules |
|---|---|---|
| Email confirmation (rider) | 24 hours | hashed, single use, a new one voids older ones |
| Password reset (rider, staff) | **30 minutes** | hashed, single use (one `UPDATE` with every condition, so concurrent use succeeds once), a new one voids older ones, purpose-bound, rider and staff tokens live in separate tables and never cross audiences; using it ends every session |
| Staff invitation | 72 hours | hashed, single use, one open invitation per email |

Links point only to `APP_URL` / `ADMIN_URL` from the environment, never to anything from the request. The token travels in the URL **fragment** (`#token=`), which browsers never send to a server or in a `Referer`. Proved by `auth-rider` "password recovery" and "email confirmation", `auth-staff` "staff password reset" and "invitations".

**Emailed links at rest (session 13, 2026-11-29; implemented locally, uncommitted, awaiting review).** Every email is queued through pg-boss, whose `pgboss.job.data` used to hold the recipient, subject and text (with the live link) in plain JSON: up to 14 days while waiting, 7 days after sending, readable by anyone with the app role's database access. Now:

- The job holds only `{ v: 1, sealed }`: the whole message as AES-256-GCM ciphertext (`encrypt`/`decrypt` in `crypto.ts`, Node's crypto; 12-byte random IV, 16-byte tag, the tag length enforced on decryption). Nothing readable stays in the table, also not after sending or failing.
- **Key:** derived with HKDF-SHA256 (Node's `hkdfSync`) from `MFA_ENCRYPTION_KEY` under the label `mrn email job v1`: a different key from the TOTP secrets', no new setting. **Rotation:** rotating `MFA_ENCRYPTION_KEY` (which already means re-enrolling every staff authenticator) also rotates this key; let the email queue drain first (no `created` or `retry` email jobs), because a job sealed with the old key cannot be opened and fails after its retries, with no message content in the error.
- **Retries and failures:** the worker decrypts at each attempt; a wrong key or an altered job fails with a fixed message that never contains the email. A failed job keeps only ciphertext. A JSON error never quotes the text.
- **Older jobs:** jobs queued in plain text before this change are still delivered; at start-up the worker encrypts the waiting ones and deletes the finished ones (history only). Shown on `myridenepal_e2e`: one waiting plain job with a live link was encrypted, then delivered (Mailpit); no plain link remained.
- Logs: no email content is logged by the API or the worker; pino-http does not log bodies.

Proved by `tests/jobs.test.ts` (ciphertext only in the table, wrong key, altered tag and ciphertext, not-JSON, older jobs delivered, sealing and deletion at start-up, delivery through the worker) and `tests/auth-units.test.ts` (every flipped bit refused, truncated tag refused).

## 5. Staff MFA

- TOTP (RFC 6238: SHA-1, 6 digits, 30 s), which every authenticator app supports. One step of clock drift either way. A code is never accepted twice: the last accepted step is stored, and verification locks the account row.
- The secret is AES-256-GCM encrypted with `MFA_ENCRYPTION_KEY`. Changing that key voids every enrolled authenticator.
- **Enrolment only from a set-up link or an accepted invitation (S1.1, implemented and tested locally 2026-11-29, uncommitted, awaiting the owner's review).** A password sign-in by a never-enrolled account answers 403 `mfa_enrolment_required` and creates no session. Set-up links: 32 random bytes, stored as SHA-256, 15 minutes, single use, a new one voids older ones and ends open enrolment sessions; issued by the console (`create`, `enrolment-link`, `reset-mfa`) or emailed by an administrator's MFA reset. Opening one (`POST /admin/auth/enrolment/start`) or accepting an invitation gives an **enrolment session** (15 minutes, never extended, `purpose = 'enrol'`), accepted only by `/mfa/setup`, `/mfa/enable`, the session state and logout; the database refuses an enrolment session marked MFA-verified. Enabling MFA replaces it with a full session (new id and CSRF token, 8 h). Every issue, start, set-up, enable and reset locks the account row first. 10 one-time recovery codes are shown once and stored hashed.
- Lost device: an administrator (`users.manage_staff`, recent password) or the server console (`npm run staff -- reset-mfa --email …`) clears it, ends that person's sessions and voids their set-up links, and issues a new set-up link (emailed by the administrator route, printed by the console; none for an inactive account).
- Audited: invitation accepted, set-up link issued (with its channel), enrolment started, enrolment, recovery-code use, reset; never a token, secret or code. Each code attempt and each refused password-only sign-in (`enrolment_required`) is in `login_events`.
- Proved by `tests/auth-units.test.ts` (RFC test vectors, drift, replay) and `tests/auth-staff.test.ts` "staff MFA" and "staff MFA first enrolment (S1.1)" (criteria A1–A18, A8b–A8f in `docs/architecture/acceptance/S1-identity-and-access.md`).
- **Trust-on-first-use limitation: remediated in S1.1, implemented and tested locally 2026-11-29, uncommitted, awaiting the owner's review** (`STAFF_MFA_ENROLMENT_REMEDIATION.md`). It stays listed as open in the handoff until the owner has reviewed and committed the change. **Remaining:** an emailed set-up link sits in plain text in the pg-boss job table while the email is queued and for pg-boss's retention after sending (as every emailed link does today); see the handoff's known issues.

## 6. Accounts and authorization

- Staff accounts come only from an invitation or the console command (`npm run staff -- create --email … --name … --role admin`, password from `STAFF_PASSWORD` or standard input). There is no public staff registration route.
- Sensitive staff actions (invitations, status and role changes, MFA reset) need the password re-entered within 10 minutes (`recentPassword` on the route; 403 `password_confirmation_required`).
- Nobody grants a permission they lack; only administrators grant or remove `admin`; nobody acts on their own account; the last active administrator keeps the role and stays active (admin role row lock, concurrent test).
- Suspended riders keep read access and can manage their own account; every write answers 403 `account_suspended`. Deactivated riders cannot sign in. Suspended or deactivated staff get the same answer as a wrong password.
- Rider emails are shown to staff only with `users.emails.view`.

## 7. Abuse limits (per process: valid for one API instance only)

**Single-instance limitation:** counters are kept in memory per process (TD-19 `shortcut:`), so running two API instances would double every limit. Shared PostgreSQL storage is planned in `RATE_LIMIT_PLAN.md` and must be in place before any multi-instance deployment.

| Route | Limit | Key |
|---|---|---|
| rider and staff sign-in | 5 per minute | email + IP |
| rider sign-up | 5 per hour | IP |
| forgot password, reset | 5 per 10 minutes | email + IP (IP alone for reset, whose body has no email) |
| staff set-up link (`enrolment/start`), invitation acceptance | **30 per 10 minutes, each endpoint its own counter** (owner, 2026-11-29: several people behind one office IP must be able to enrol; the 256-bit single-use tokens make guessing pointless) | IP |
| MFA codes, password confirmation, password change, confirmation resend | 5 per minute | session |
| everything under `/api` | `RATE_LIMIT_PER_MINUTE` (120) | IP |

Proved by `auth-rider` "abuse limits" and `auth-staff` "one-time-link rate limit".

## 8. Audit and sign-in history

`login_events` records every sign-in and MFA attempt (outcome, keyed IP hash, user agent), shown to riders at `GET /api/v1/me/login-activity`. `audit_logs` (append-only) records: `rider.email_verified`, `rider.password_reset`, `rider.password_changed`, `rider.sessions_revoked`, `rider.suspended`, `rider.reinstated`, `staff.created_by_console`, `staff.invited`, `staff.invitation_accepted`, `staff.mfa_enrolled`, `staff.mfa_recovery_code_used`, `staff.mfa_reset`, `staff.password_changed`, `staff.password_reset`, `staff.password_reset_sent`, `staff.roles_changed` (before/after), `staff.suspended`, `staff.deactivated`, `staff.reactivated`, `staff.sessions_revoked`. No entry holds a password, token, code or raw IP address.

## 9. Languages (Q-17)

- The API returns stable error **codes** (`invalid_credentials`, `csrf_failed`…) and field keys; the web apps show their own text for each code, in the reader's language. The English `message` is a fallback for logs and tools.
- Emails come from `src/modules/auth/messages.ts`, one catalogue per locale. `users.locale` (`en` or `ne`) picks the catalogue; a key missing in Nepali falls back to English. The Nepali catalogue is empty until a human translator fills it: nothing is machine-translated.
- Dates are sent as ISO 8601 in UTC; the web apps format dates and numbers with `Intl` for the reader's locale.
- Riders' own words (names, bios, reports) are never translated.

## 10. Not built yet (named so nobody assumes it)

Rider MFA (optional), staff "where you are signed in" list, role creation and editing (P2: roles are read-only in S1), the public rider profile, the staff ↔ rider account link (no-self-review, S3), expired-session clean-up job (expired rows are deleted when presented), CAPTCHA (Q-25), and the frontend and admin screens for all of the above.
