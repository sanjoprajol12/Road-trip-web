# Staff MFA First Enrolment: Limitation and Remediation Plan

Status: **remediation implemented and tested locally (S1.1, implemented and tested locally 2026-11-29, uncommitted, awaiting the owner's review)**: migration 0006, `src/modules/auth/enrolment.ts`, the staff auth, admin and console changes; every §3 case passes (criteria A1–A18 and A8b–A8f, `docs/architecture/acceptance/S1-identity-and-access.md`). Until the owner reviews and commits it, the limitation below is treated as still in force. Earlier status (2026-11-29): limitation in force, remediation planned. **Mandatory pre-production requirement (owner, 2026-11-29):** the seven cases in §3 are implemented and pass before any real staff account is created. The limitation stays documented here, in `ACCOUNT_AND_SESSION_POLICY.md` §5 and in the handoff until the remediation below is implemented and its tests pass.

## 1. What is true today (S1, backend ee8e92c)

- A staff session that has passed only the password check is "MFA pending": at most 10 minutes, no sliding, and accepted only by `/api/v1/admin/auth/*`. With it, a person can read the session state, start and finish authenticator enrolment (`/mfa/setup`, `/mfa/enable`), verify a code (`/mfa/verify`) and log out. Password confirmation and password change refuse it (`mfa_required`), and **every permission route refuses it** (401 `mfa_required`, tested). So a password alone never makes a staff account normally usable.
- **The gap (trust on first use):** for an account that has **never enrolled**, the password alone lets someone enrol **their own** authenticator. From then on that person holds both factors and the account is fully usable. This affects accounts between creation (invitation acceptance or the console command) and their first enrolment, and accounts whose MFA was reset.
- Who could exploit it: someone who learned a new staff member's password before that person enrolled (shared in chat, reused, guessed). The rate limits (5 sign-ins per minute per email and IP) and the audit entry `staff.mfa_enrolled` make it slower and visible, but do not prevent it.

## 2. Can enrolment be bound to a single-use enrolment credential? Yes.

Enrolment becomes possible **only** with a short-lived, single-use credential that proves something other than the password: control of the invited mailbox (invitation), access to the server (console), or an administrator's deliberate reset. A password-only sign-in of a never-enrolled account creates **no session at all**.

### Design

| Element | Rule |
|---|---|
| Enrolment credential | 32 random bytes, stored as SHA-256 in `staff_tokens` with purpose `mfa_enrol` (CHECK extended), **15 minutes**, single use (the same one-`UPDATE` consumption as reset tokens), a new one voids older ones, bound to one staff account |
| Enrolment session | consuming the credential creates a staff session flagged `purpose = 'enrol'` (new column, CHECK `sign_in` / `enrol`), at most 15 minutes, accepted **only** by `/mfa/setup` and `/mfa/enable` (and logout). `/mfa/enable` replaces it with a full session (rotation), as today |
| Invitation acceptance | sets the password **and** consumes the invitation in one transaction, then returns an enrolment session directly. The invited person enrols on the same screen, without a separate password sign-in. The invitation (72 h, mailbox proof) is the binding |
| Console command | `npm run staff -- create …` prints a one-time enrolment link (`ADMIN_URL/enrol#token=…`, 15 min) instead of relying on a later password sign-in; `staff -- enrolment-link --email …` issues a new one |
| Administrator MFA reset | clears the authenticator, ends every session, and **emails an enrolment link** to the person (`users.manage_staff` + recent password, as today). Audited `staff.mfa_reset` and `staff.mfa_enrolment_link_sent` |
| Password sign-in, never enrolled | answers 403 `mfa_enrolment_required` ("Ask an administrator for a new set-up link"), records `login_events` outcome `enrolment_required`, creates **no** session. Enrolled accounts keep today's two-step sign-in |
| `/mfa/setup`, `/mfa/enable` | refuse a sign-in session (`purpose = 'sign_in'`); accept only an enrolment session |
| Existing never-enrolled accounts at deployment | listed by the migration's release note; each gets an enrolment link from the console |

### Residual risk after the remediation

Someone who controls the invited mailbox during the 72 hours can accept the invitation and enrol: inherent to email invitations. Mitigations already in place: the inviter must re-enter their password, invitations are audited with the inviter, and staff lists show who is enrolled. A stronger optional step (owner's choice): a short code shown to the inviter when sending the invitation and passed to the person by another channel (phone, in person), required at acceptance.

## 3. Tests the remediation must add (before it counts as done)

1. A never-enrolled account signing in with the right password gets 403 `mfa_enrolment_required` and no session row exists afterwards.
2. `/mfa/setup` and `/mfa/enable` refuse a sign-in session and a guest; they accept only an enrolment session.
3. Invitation acceptance returns an enrolment session; enabling MFA turns it into a full session (new session id and CSRF token); the invitation and the enrolment credential cannot be reused.
4. An enrolment credential expires after 15 minutes, works once (also under concurrent use), voids older ones, and never works for another account or as a password reset token.
5. Administrator MFA reset emails a link to the person, ends their sessions, and the old authenticator stops working.
6. The console command's link enrols the first administrator end to end.
7. Audit and `login_events` entries for each step.

## 4. Size and placement

Small (about a day): one migration (purpose values, session `purpose` column), changes to `staff-auth.routes.ts`, `accounts.routes.ts`, `console.ts`, and the tests above. It belongs with the S1 admin screens (the enrolment screen is built once, for the final flow). It must be done **before any real staff account is created on a shared or production database**.
