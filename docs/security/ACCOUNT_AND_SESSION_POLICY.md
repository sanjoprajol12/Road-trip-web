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

**Expiry in the session state (S1.2b, E1).** `GET /admin/auth/session` (and the staff sign-in, verify, enrolment-start and invitation-acceptance responses) include `expiresAt: { idle, absolute }`, computed by the server: `null` without a session; for a password-pending or an enrolment session, its short limits (neither slides); for a full session, the idle end after this request's own sliding (a request slides it at most once a minute) and the absolute end, which never moves (a password change keeps it). The staff portal compares these with the server's clock (the response `Date` header), warns two minutes before the idle end and five minutes before the absolute end, never calls the API on a timer, extends only when the person chooses "Stay signed in", and signs out on the server at the end.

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

**Emailed links at rest (sessions 13 and 15, 2026-11-29; pushed by the owner in 212837b and b5f88c4).** Every email is queued through pg-boss. Before session 13, `pgboss.job.data` held the recipient, subject and text (with the live link) in plain JSON: up to 14 days while waiting and 7 days after sending, readable by anyone with the app role's database access.

**What is stored now**

- `pgboss.job.data` holds only `{ v: 1, sealed }`: the whole message as AES-256-GCM ciphertext (`encrypt`/`decrypt` in `crypto.ts`, Node's crypto). `decrypt` accepts only exactly `iv.tag.ciphertext` in canonical unpadded base64url, with a 12-byte IV and a 16-byte tag (`authTagLength: 16`).
- `pgboss.job.output` (the error of a failed attempt) holds only `email delivery failed (code …, smtp …, stage …)`: nodemailer's error code, the SMTP status and the SMTP stage. Its message, the server's reply and the recipient list are dropped (session 15), because pg-boss stores every own property of the error. Jobs that failed before session 15 may still carry a recipient address in `output` until their retention ends; they never carried the message body (a refused recipient fails before the body is sent).
- A job that cannot be opened (wrong key, altered) fails with a fixed message without content. No email content is logged by the API or the worker; pino-http does not log bodies.

**Key.** HKDF-SHA256 (Node's `hkdfSync`) from `MFA_ENCRYPTION_KEY`, label `mrn email job v1`: a different key from the TOTP secrets', no new setting. The API and the worker must have the **same** `MFA_ENCRYPTION_KEY`.

**Versions referred to below (Road-trip-web `develop`).** `882b703` and earlier: before S1.1 and TD-28 (plain email jobs, password-only staff enrolment). `212837b`: S1.1, S1.2 and TD-28 (sealed email jobs; the worker reads both formats and seals older jobs at start-up). `b5f88c4`: session 15 hardening (the sweep also every 10 minutes, sanitised send errors, strict ciphertext parsing). Deploy `b5f88c4` or later.

**Compatibility (from the code).**

| Component | Writes | Reads |
|---|---|---|
| API `882b703` or earlier | plain email jobs | — |
| API `212837b` or later | sealed jobs only | — |
| Worker `882b703` or earlier | — | plain only: **every sealed job fails** after 5 retries and its email is never sent |
| Worker `212837b` or later | seals waiting plain jobs, deletes finished plain jobs | plain and sealed |

Migration 0006 (S1.1) only adds `staff_sessions.purpose` with a default and widens two `CHECK` lists, so an API from before S1.1 keeps working after it; the worker needs no migration of its own. The API and the worker must run with the **same** `MFA_ENCRYPTION_KEY`; if they do not, every sealed job fails with "queued email could not be decrypted".

**Deployment order (required).**

1. Back up the database; make sure `MFA_ENCRYPTION_KEY` is in its separate secured backup (see Backups).
2. Apply the migrations as `mrn_owner` (0006 and anything later). Safe while the old API and worker still run.
3. Deploy and start the **new worker**, and stop the old worker. The new worker delivers both formats.
4. Deploy the new API, then stop **every** old API process. Until the last one stops it can still queue plain jobs; the new worker seals or deletes them within 10 minutes.
5. Ten minutes after the last old API process has stopped, check:
   ```sql
   select state, (data ? 'sealed') as sealed, count(*)
   from pgboss.job where name = 'email.send'
   group by 1, 2 order by 1, 2;
   ```
   No row may have `sealed = false`, except `active` rows (a send in progress: swept once it finishes).
6. One API instance only, until R1 (rate limits are in memory per process).

**If plain jobs remain after step 5.**

- `created` or `retry`, `sealed = false`: the sweep is not running. Check that the new worker is running and its log shows no "plain email job sweep failed"; restarting the worker runs the sweep at once.
- `completed`, `failed` or `cancelled`, `sealed = false`: the same; they are deleted by the next sweep.
- Still present after a sweep: these are jobs that are not valid email messages (L4, only possible through direct database writes). Inspect them without printing `data`, then delete them after review: `delete from pgboss.job where name = 'email.send' and not (data ? 'sealed') and state <> 'active';`.
- Failed jobs from before session 15 may still hold a recipient address in `output`; nothing reads it, and pg-boss deletes them when their retention ends. To remove them earlier, delete those finished `email.send` jobs after review.

**Rollback (restrictions).**

- **The API first.** Rolling the API back to `212837b` (from `b5f88c4`) needs nothing else. Rolling it back to `882b703` or earlier **reinstates password-only staff enrolment** (the S1.1 fix is gone): never do this once any real staff account exists. It would also start queuing plain email jobs again.
- **The worker only after the API, and only after the email queue has no sealed job** in `created`, `retry` or `active` (the query above). A worker from `882b703` or earlier fails every sealed job. Rolling the worker back to `212837b` is safe (it reads both formats; it sweeps only at start-up and keeps unsanitised send errors).
- **Database:** a restore from before session 13 brings back plain links in `pgboss.job` (each token still expires on its own lifetime); a restore needs the `MFA_ENCRYPTION_KEY` that was current when the backup was taken. There is no committed down-migration for 0006 (the tested reverse SQL is in the session 9 report); restoring a backup is the supported way back.

**Draining the queue (used by rotation and worker rollback).** Wait until the query above shows no `email.send` job in `created`, `retry` or `active`. A job in `retry` waits between attempts: pg-boss backs off exponentially with random jitter (30 s × 2ⁿ × 1–2 for retry n = 0…4), so a job that keeps failing takes about 15½ to 31 minutes to reach `failed` after its first failure. Draining can take that long.

**Rotating `MFA_ENCRYPTION_KEY`.** There is no re-encryption mechanism: old ciphertext is readable only with the old key. Rotation voids every staff authenticator (the TOTP secrets are encrypted with it) and changes the email key with it.

1. Plan staff re-enrolment: everyone will need a new set-up link.
2. Stop email producers: take the API out of service.
3. Let the worker drain (see Draining the queue).
4. Stop the worker.
5. Set the new key in every API and worker environment (the same value everywhere) and in the secured key backup.
6. Start the worker, then the API.
7. Reset MFA for every staff account: `npm run staff -- reset-mfa --email …` prints a new set-up link.

Jobs still sealed with the old key fail after 5 retries with a fixed message; their content is not recoverable without the old key, so the links they carried must be issued again (new set-up link, invitation or reset). **If the key is lost**, queued emails and every TOTP secret are unrecoverable.

**Backups.** A database backup is readable only together with the `MFA_ENCRYPTION_KEY` that was current when it was taken: keep the key in a separate, access-controlled secret store with its own backup, never next to the database dump. Restoring a backup after a rotation leaves its queued emails and TOTP secrets unreadable with the new key. Backups taken before session 13 hold plain links in `pgboss.job`: treat them as sensitive until they age out.

**Accepted limitations (owner review, session 15; technical debt in TD-28).**

- **L3, coupled keys:** the email key cannot be rotated alone; rotating it means rotating `MFA_ENCRYPTION_KEY` and re-enrolling every staff member. A dedicated `EMAIL_JOB_KEY` can replace the derivation later without a format change (`v` marks the version).
- **L4, foreign plain jobs:** a plain `email.send` job that is not a valid message (only possible through direct database writes) is not encrypted by the sweep; the worker fails it visibly, and it is deleted once finished.

Proved by `tests/jobs.test.ts` (ciphertext only in the table; wrong key, altered tag and ciphertext, not-JSON; older jobs delivered; sealing and deletion; sanitised send failures; delivery through the worker) and `tests/auth-units.test.ts` (every flipped bit fails authentication; truncated or long tags and IVs, extra segments, invalid characters, padding and non-canonical encodings refused).

## 5. Staff MFA

- TOTP (RFC 6238: SHA-1, 6 digits, 30 s), which every authenticator app supports. One step of clock drift either way. A code is never accepted twice: the last accepted step is stored, and verification locks the account row.
- The secret is AES-256-GCM encrypted with `MFA_ENCRYPTION_KEY`. Changing that key voids every enrolled authenticator.
- **Enrolment only from a set-up link or an accepted invitation (S1.1, pushed by the owner in 212837b, 2026-11-29).** A password sign-in by a never-enrolled account answers 403 `mfa_enrolment_required` and creates no session. Set-up links: 32 random bytes, stored as SHA-256, 15 minutes, single use, a new one voids older ones and ends open enrolment sessions; issued by the console (`create`, `enrolment-link`, `reset-mfa`) or emailed by an administrator's MFA reset. Opening one (`POST /admin/auth/enrolment/start`) or accepting an invitation gives an **enrolment session** (15 minutes, never extended, `purpose = 'enrol'`), accepted only by `/mfa/setup`, `/mfa/enable`, the session state and logout; the database refuses an enrolment session marked MFA-verified. Enabling MFA replaces it with a full session (new id and CSRF token, 8 h). Every issue, start, set-up, enable and reset locks the account row first. 10 one-time recovery codes are shown once and stored hashed.
- Lost device: an administrator (`users.manage_staff`, recent password) or the server console (`npm run staff -- reset-mfa --email …`) clears it, ends that person's sessions and voids their set-up links, and issues a new set-up link (emailed by the administrator route, printed by the console; none for an inactive account).
- Audited: invitation accepted, set-up link issued (with its channel), enrolment started, enrolment, recovery-code use, reset; never a token, secret or code. Each code attempt and each refused password-only sign-in (`enrolment_required`) is in `login_events`.
- Proved by `tests/auth-units.test.ts` (RFC test vectors, drift, replay) and `tests/auth-staff.test.ts` "staff MFA" and "staff MFA first enrolment (S1.1)" (criteria A1–A18, A8b–A8f in `docs/architecture/acceptance/S1-identity-and-access.md`).
- **Trust-on-first-use limitation: remediated in S1.1** (`STAFF_MFA_ENROLMENT_REMEDIATION.md`), pushed by the owner in 212837b, 2026-11-29. Emailed set-up links are no longer stored readable in the pg-boss job table (TD-28, §4).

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
| forgot password | 5 per 10 minutes | email + IP |
| staff password reset (`password/reset`) | **30 per 10 minutes**, its own counter (owner, 2026-11-29, E3: the body has no email, so the recovery key collapsed to the IP) | IP |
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
