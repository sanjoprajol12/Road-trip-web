import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { Request } from 'express';
import { z } from 'zod';
import { PERMISSIONS } from '../../common/authz/permissions.js';
import { AppError } from '../../common/errors.js';
import type { AppContext } from '../../context.js';
import type { Db } from '../../database/client.js';
import type { ApiRegistry } from '../../http/api.js';
import {
  staffAccountRoles,
  staffAccounts,
  staffInvitationRoles,
  staffInvitations,
  staffRecoveryCodes,
  staffSessions,
  staffTokens,
} from './auth.tables.js';
import {
  decrypt,
  encrypt,
  matchTotp,
  newRecoveryCodes,
  newTotpSecret,
  normaliseRecoveryCode,
  sha256,
} from './crypto.js';
import { lockStaff, voidEnrolmentTokens } from './enrolment.js';
import { authLimiters } from './limits.js';
import { mailText } from './messages.js';
import { burnPasswordCheck, hashPassword, passwordInput, verifyPassword } from './password.js';
import {
  clearSessionCookie,
  createSession,
  type NewSession,
  deleteSession,
  revokeSessions,
  rotateSession,
  setSessionCookie,
} from './sessions.js';
import {
  acceptNewPassword,
  audit,
  consumeToken,
  emailSchema,
  invalidToken,
  issueToken,
  recordLogin,
  tokenBody,
} from './support.js';

// Staff authentication (SA-1…SA-11, Q-02, Q-27). Separate accounts, cookie, tables and tokens from riders.
// Sign-in is two steps: the password creates a short "MFA pending" session that only /admin/auth/* accepts;
// the authenticator code (or a recovery code) replaces it with a full session. MFA is required for staff.
// A never-enrolled account gets no session from its password: enrolment starts only from an enrolment link
// or an accepted invitation, in an `enrol` session that only MFA set-up accepts (enrolment.ts).

const mfaState = z.enum(['enroll', 'verify', 'verified']);
const staffSelf = z
  .object({
    id: z.uuid(),
    email: z.string(),
    name: z.string(),
    isAdmin: z.boolean(),
    permissions: z.array(z.enum(PERMISSIONS)),
  })
  .meta({ id: 'StaffSelf' });
const staffSession = z
  .object({
    data: z.object({
      staff: staffSelf.nullable(),
      mfa: mfaState.nullable(),
      csrfToken: z.string().nullable(),
      // When this session ends unless used again (idle, sliding on requests) and at the latest (absolute,
      // never extended). Computed by the server; null without a session.
      expiresAt: z
        .object({ idle: z.iso.datetime(), absolute: z.iso.datetime() })
        .nullable()
        .meta({ id: 'StaffSessionExpiry' }),
    }),
  })
  .meta({ id: 'StaffSessionState' });

const expiryOf = (s: { idleExpiresAt: Date; absoluteExpiresAt: Date }) => ({
  idle: s.idleExpiresAt.toISOString(),
  absolute: s.absoluteExpiresAt.toISOString(),
});
const done = z.object({ data: z.object({ status: z.literal('ok') }) });
const accepted = z.object({ data: z.object({ status: z.literal('check_email') }) });
const mfaSetup = z
  .object({ data: z.object({ secret: z.string(), otpauthUri: z.string() }) })
  .meta({ id: 'MfaSetup' });
const mfaEnabled = z
  .object({ data: z.object({ recoveryCodes: z.array(z.string()), csrfToken: z.string() }) })
  .meta({ id: 'MfaEnabled' });
const csrfOnly = z.object({ data: z.object({ csrfToken: z.string() }) });
const ok = { data: { status: 'ok' as const } };

const invalidCode = () => new AppError(401, 'invalid_code', 'That code is not correct. Please try again.');

export function registerStaffAuth(api: ApiRegistry, ctx: AppContext) {
  const { db } = ctx.database;
  const limit = authLimiters(ctx);
  const codeLimit = limit.secondFactor('staff-mfa');
  const recoveryLimit = limit.recovery('staff');
  const enrolLimit = limit.tokenLink('staff-enrol');
  const inviteLimit = limit.tokenLink('staff-invite');
  // The reset body has no email either, so the recovery key would collapse to the IP: its own link limit.
  const resetLimit = limit.tokenLink('staff-reset');
  const link = (path: string, token: string) => `${ctx.adminUrl}${path}#token=${encodeURIComponent(token)}`;
  const account = async (id: string) =>
    (await db.select().from(staffAccounts).where(eq(staffAccounts.id, id)))[0]!;

  /** The session state; `next` is a session created by this request (it replaces the one in `req.auth`). */
  async function state(req: Request, next?: NewSession) {
    if (req.identity.kind !== 'staff')
      return { data: { staff: null, mfa: null, csrfToken: null, expiresAt: null } };
    const a = await account(req.identity.staffId);
    const mfa = req.identity.mfaVerified ? 'verified' : a.mfaEnrolledAt ? 'verify' : 'enroll';
    return {
      data: {
        staff: {
          ...a,
          isAdmin: req.identity.isAdmin,
          // Shown only to shape the portal's navigation; the API checks every permission itself (SA-6).
          permissions: req.identity.mfaVerified
            ? req.identity.isAdmin
              ? [...PERMISSIONS]
              : [...req.identity.permissions]
            : [],
        },
        mfa: mfa as z.infer<typeof mfaState>,
        csrfToken: next?.csrfToken ?? req.auth!.csrfToken,
        expiresAt: expiryOf(next ?? req.auth!),
      },
    };
  }
  const requireMfa = (req: Request) => {
    if (!req.auth?.mfaVerified)
      throw new AppError(401, 'mfa_required', 'Please complete two-step verification.');
  };
  const requireEnrolment = (req: Request) => {
    if (req.auth?.purpose !== 'enrol')
      throw new AppError(
        403,
        'enrolment_session_required',
        'Two-step verification is set up only from a set-up link. Ask an administrator for a new one.',
      );
  };
  /** Locks the account and checks this request's session still exists (a reset may have ended it). */
  async function lockForEnrolment(tx: Db, req: Request) {
    const a = await lockStaff(tx, req.auth!.accountId);
    const [live] = await tx
      .select({ id: staffSessions.id })
      .from(staffSessions)
      .where(eq(staffSessions.id, req.auth!.sessionId));
    if (!a || !live) throw new AppError(401, 'unauthenticated', 'Please sign in to the staff portal.');
    return a;
  }

  api.route({
    method: 'get',
    path: '/api/v1/admin/auth/session',
    access: 'public',
    tag: 'Staff auth',
    summary: 'The signed-in staff member (or null), the MFA step, and the CSRF token',
    response: { description: 'Session state', schema: staffSession },
    handler: ({ req }) => state(req),
  });

  api.route({
    method: 'post',
    path: '/api/v1/admin/auth/login',
    access: 'public',
    tag: 'Staff auth',
    summary: 'Staff sign-in, step 1 (password). Rider credentials never work here (SA-7)',
    before: [limit.login('staff')],
    body: z.object({ email: emailSchema, password: passwordInput }),
    response: { description: 'Password accepted; the MFA step follows', schema: staffSession },
    handler: async ({ body, req, res }) => {
      const [a] = await db.select().from(staffAccounts).where(eq(staffAccounts.email, body.email));
      if (!a) await burnPasswordCheck(body.password);
      const valid = a ? await verifyPassword(a.passwordHash, body.password) : false;
      // Inactive staff get the same answer as a wrong password: nothing to learn about staff accounts.
      if (!a || !valid || a.status !== 'active') {
        await recordLogin(
          db,
          ctx,
          req,
          'staff',
          a?.id ?? null,
          a && valid ? 'account_inactive' : 'bad_credentials',
        );
        throw new AppError(401, 'invalid_credentials', 'The email or password is not correct.');
      }
      // Never enrolled: the password alone must not let anyone attach their own authenticator. No session.
      if (!a.mfaEnrolledAt) {
        await recordLogin(db, ctx, req, 'staff', a.id, 'enrolment_required');
        throw new AppError(
          403,
          'mfa_enrolment_required',
          'Two-step verification is not set up for this account yet. Ask an administrator for a new set-up link.',
        );
      }
      if (req.auth) await deleteSession(db, 'staff', req.auth.sessionId);
      const s = await createSession(db, ctx, req, 'staff', a.id, { confirmed: true });
      await recordLogin(db, ctx, req, 'staff', a.id, 'success');
      setSessionCookie(ctx, res, 'staff', s.token, s.absoluteExpiresAt);
      return {
        data: {
          staff: { ...a, isAdmin: false, permissions: [] },
          mfa: 'verify' as const,
          csrfToken: s.csrfToken,
          expiresAt: expiryOf(s),
        },
      };
    },
  });

  api.route({
    method: 'post',
    path: '/api/v1/admin/auth/mfa/setup',
    access: 'staff-account',
    tag: 'Staff auth',
    summary: 'Start authenticator enrolment: a new TOTP secret (enrolment session only)',
    before: [codeLimit],
    response: { description: 'Secret for the authenticator app', schema: mfaSetup },
    handler: async ({ req }) => {
      requireEnrolment(req);
      const secret = newTotpSecret();
      const a = await db.transaction(async (tx) => {
        const locked = await lockForEnrolment(tx, req);
        if (locked.mfaEnrolledAt)
          throw new AppError(409, 'conflict', 'Two-step verification is already set up.');
        await tx
          .update(staffAccounts)
          .set({ mfaSecretEnc: encrypt(secret, ctx.mfaKey), updatedAt: sql`now()` })
          .where(eq(staffAccounts.id, locked.id));
        return locked;
      });
      const label = encodeURIComponent(`My Ride Nepal Staff:${a.email}`);
      const otpauthUri = `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent('My Ride Nepal Staff')}&algorithm=SHA1&digits=6&period=30`;
      return { data: { secret, otpauthUri } };
    },
  });

  api.route({
    method: 'post',
    path: '/api/v1/admin/auth/mfa/enable',
    access: 'staff-account',
    tag: 'Staff auth',
    summary:
      'Finish enrolment with a code from the app (enrolment session only); a new full session and 10 recovery codes, shown once',
    before: [codeLimit],
    body: z.object({ code: z.string().trim().max(10) }),
    response: { description: 'Enrolled and signed in', schema: mfaEnabled },
    handler: async ({ body, req, res }) => {
      requireEnrolment(req);
      const codes = newRecoveryCodes();
      const s = await db.transaction(async (tx) => {
        const a = await lockForEnrolment(tx, req);
        if (a.mfaEnrolledAt || !a.mfaSecretEnc)
          throw new AppError(409, 'conflict', 'Start the set-up again.');
        const step = matchTotp(decrypt(a.mfaSecretEnc, ctx.mfaKey), body.code, a.mfaLastStep);
        if (step === null) return null;
        await tx
          .update(staffAccounts)
          .set({ mfaEnrolledAt: sql`now()`, mfaLastStep: step, updatedAt: sql`now()` })
          .where(eq(staffAccounts.id, a.id));
        await tx.delete(staffRecoveryCodes).where(eq(staffRecoveryCodes.staffAccountId, a.id));
        await tx
          .insert(staffRecoveryCodes)
          .values(codes.map((c) => ({ staffAccountId: a.id, codeHash: sha256(normaliseRecoveryCode(c)) })));
        await audit(tx, ctx, req, {
          actor: { type: 'staff', id: a.id },
          action: 'staff.mfa_enrolled',
          subject: { type: 'staff_account', id: a.id },
        });
        await recordLogin(tx, ctx, req, 'staff', a.id, 'mfa_success');
        await voidEnrolmentTokens(tx, a.id);
        // Replaces the enrolment session: new id, new CSRF token, a full 8 h session (never the old cookie).
        return rotateSession(tx, ctx, req, res, { mfaVerified: true, confirmed: true });
      });
      if (!s) {
        await recordLogin(db, ctx, req, 'staff', req.auth!.accountId, 'mfa_failed');
        throw invalidCode();
      }
      return { data: { recoveryCodes: codes, csrfToken: s.csrfToken } };
    },
  });

  api.route({
    method: 'post',
    path: '/api/v1/admin/auth/mfa/verify',
    access: 'staff-account',
    tag: 'Staff auth',
    summary: 'Staff sign-in, step 2: an authenticator code or a one-time recovery code',
    before: [codeLimit],
    body: z.union([
      z.object({ code: z.string().trim().max(10) }),
      z.object({ recoveryCode: z.string().trim().max(20) }),
    ]),
    response: { description: 'Signed in', schema: staffSession },
    handler: async ({ body, req, res }) => {
      const a = await account(req.auth!.accountId);
      if (req.auth!.purpose === 'enrol' || !a.mfaEnrolledAt || !a.mfaSecretEnc)
        throw new AppError(409, 'conflict', 'Set up two-step verification first.');
      const s = await db.transaction(async (tx) => {
        if ('code' in body) {
          // Lock the account row so two requests cannot accept the same code (replay protection).
          const [locked] = await tx
            .select()
            .from(staffAccounts)
            .where(eq(staffAccounts.id, a.id))
            .for('update');
          const step = matchTotp(decrypt(a.mfaSecretEnc!, ctx.mfaKey), body.code, locked!.mfaLastStep);
          if (step === null) return null;
          await tx.update(staffAccounts).set({ mfaLastStep: step }).where(eq(staffAccounts.id, a.id));
        } else {
          const [used] = await tx
            .update(staffRecoveryCodes)
            .set({ usedAt: sql`now()` })
            .where(
              and(
                eq(staffRecoveryCodes.staffAccountId, a.id),
                eq(staffRecoveryCodes.codeHash, sha256(normaliseRecoveryCode(body.recoveryCode))),
                isNull(staffRecoveryCodes.usedAt),
              ),
            )
            .returning({ id: staffRecoveryCodes.id });
          if (!used) return null;
          await audit(tx, ctx, req, {
            actor: { type: 'staff', id: a.id },
            action: 'staff.mfa_recovery_code_used',
            subject: { type: 'staff_account', id: a.id },
          });
        }
        await recordLogin(tx, ctx, req, 'staff', a.id, 'mfa_success');
        return rotateSession(tx, ctx, req, res, { mfaVerified: true, confirmed: true });
      });
      if (!s) {
        await recordLogin(db, ctx, req, 'staff', a.id, 'mfa_failed');
        throw invalidCode();
      }
      req.identity = { ...req.identity, mfaVerified: true } as typeof req.identity;
      return state(req, s);
    },
  });

  api.route({
    method: 'post',
    path: '/api/v1/admin/auth/logout',
    access: 'staff-account',
    tag: 'Staff auth',
    summary: 'Sign out of the staff portal on this device',
    handler: async ({ req, res }) => {
      await deleteSession(db, 'staff', req.auth!.sessionId);
      clearSessionCookie(ctx, res, 'staff');
      res.status(204).end();
    },
  });

  api.route({
    method: 'post',
    path: '/api/v1/admin/auth/confirm-password',
    access: 'staff-account',
    tag: 'Staff auth',
    summary: 'Re-enter the password before a privilege change (valid 10 minutes)',
    before: [limit.secondFactor('staff-confirm')],
    body: z.object({ password: passwordInput }),
    response: { description: 'Confirmed', schema: done },
    handler: async ({ body, req }) => {
      requireMfa(req);
      const a = await account(req.auth!.accountId);
      if (!(await verifyPassword(a.passwordHash, body.password)))
        throw new AppError(401, 'invalid_credentials', 'The password is not correct.');
      await db
        .update(staffSessions)
        .set({ confirmedAt: sql`now()` })
        .where(eq(staffSessions.id, req.auth!.sessionId));
      return ok;
    },
  });

  api.route({
    method: 'put',
    path: '/api/v1/admin/auth/password',
    access: 'staff-account',
    tag: 'Staff auth',
    summary: 'Change your staff password. Every other staff session ends and this one gets a new id',
    before: [limit.secondFactor('staff-password')],
    body: z.object({ currentPassword: passwordInput, newPassword: z.string().max(1024) }),
    response: { description: 'Changed; new CSRF token', schema: csrfOnly },
    handler: async ({ body, req, res }) => {
      requireMfa(req);
      const a = await account(req.auth!.accountId);
      if (!(await verifyPassword(a.passwordHash, body.currentPassword)))
        throw new AppError(400, 'validation_failed', 'Some fields need attention.', {
          currentPassword: ['The current password is not correct.'],
        });
      await acceptNewPassword(ctx, body.newPassword, 'newPassword');
      const passwordHash = await hashPassword(body.newPassword);
      const s = await db.transaction(async (tx) => {
        await tx
          .update(staffAccounts)
          .set({ passwordHash, passwordChangedAt: sql`now()`, updatedAt: sql`now()` })
          .where(eq(staffAccounts.id, a.id));
        await revokeSessions(tx, 'staff', a.id);
        await audit(tx, ctx, req, {
          actor: { type: 'staff', id: a.id },
          action: 'staff.password_changed',
          subject: { type: 'staff_account', id: a.id },
        });
        return createSession(tx, ctx, req, 'staff', a.id, {
          mfaVerified: true,
          absoluteExpiresAt: req.auth!.absoluteExpiresAt,
        });
      });
      setSessionCookie(ctx, res, 'staff', s.token, s.absoluteExpiresAt);
      await ctx.sendMail({ to: a.email, ...mailText('en', 'passwordChanged') });
      return { data: { csrfToken: s.csrfToken } };
    },
  });

  api.route({
    method: 'post',
    path: '/api/v1/admin/auth/password/forgot',
    access: 'public',
    tag: 'Staff auth',
    summary: 'Email a staff password reset link (to the staff portal only). Same answer for any email',
    before: [recoveryLimit],
    body: z.object({ email: emailSchema }),
    response: { status: 202, description: 'Check your email', schema: accepted },
    handler: async ({ body }) => {
      const [a] = await db.select().from(staffAccounts).where(eq(staffAccounts.email, body.email));
      if (a && a.status === 'active') {
        const token = await issueToken(db, 'staff', a.id, 'password_reset');
        await ctx.sendMail({
          to: a.email,
          ...mailText('en', 'passwordReset', link('/reset-password', token)),
        });
      }
      return { data: { status: 'check_email' as const } };
    },
  });

  api.route({
    method: 'post',
    path: '/api/v1/admin/auth/password/reset',
    access: 'public',
    tag: 'Staff auth',
    summary: 'Choose a new staff password with a reset token (single use, 30 minutes). Every session ends',
    before: [resetLimit],
    body: z.object({ token: z.string().min(10).max(200), password: z.string().max(1024) }),
    response: { description: 'Password changed; sign in again (with MFA)', schema: done },
    handler: async ({ body, req, res }) => {
      await acceptNewPassword(ctx, body.password);
      const passwordHash = await hashPassword(body.password);
      const a = await db.transaction(async (tx) => {
        const id = await consumeToken(tx, 'staff', body.token, 'password_reset');
        if (!id) return null;
        const [row] = await tx
          .update(staffAccounts)
          .set({ passwordHash, passwordChangedAt: sql`now()`, updatedAt: sql`now()` })
          .where(and(eq(staffAccounts.id, id), eq(staffAccounts.status, 'active')))
          .returning();
        if (!row) return null;
        await revokeSessions(tx, 'staff', id);
        await audit(tx, ctx, req, {
          actor: { type: 'staff', id },
          action: 'staff.password_reset',
          subject: { type: 'staff_account', id },
        });
        return row;
      });
      if (!a) throw invalidToken();
      clearSessionCookie(ctx, res, 'staff');
      await ctx.sendMail({ to: a.email, ...mailText('en', 'passwordChanged') });
      return ok;
    },
  });

  api.route({
    method: 'post',
    path: '/api/v1/admin/auth/invitations/accept',
    access: 'public',
    tag: 'Staff auth',
    summary:
      'Accept a staff invitation (single use, 72 hours), choose a password, and get an enrolment session for MFA set-up (SA-3, P4)',
    before: [inviteLimit],
    body: tokenBody.extend({ name: z.string().trim().min(2).max(80), password: z.string().max(1024) }),
    response: {
      status: 201,
      description: 'Account created; an enrolment session follows (set up MFA next)',
      schema: staffSession,
    },
    handler: async ({ body, req, res }) => {
      await acceptNewPassword(ctx, body.password);
      const passwordHash = await hashPassword(body.password);
      const created = await db.transaction(async (tx) => {
        const [inv] = await tx
          .update(staffInvitations)
          .set({ acceptedAt: sql`now()` })
          .where(
            and(
              eq(staffInvitations.tokenHash, sha256(body.token)),
              isNull(staffInvitations.acceptedAt),
              isNull(staffInvitations.revokedAt),
              gt(staffInvitations.expiresAt, sql`now()`),
            ),
          )
          .returning();
        if (!inv) return null;
        const [a] = await tx
          .insert(staffAccounts)
          .values({ email: inv.email, name: body.name, passwordHash })
          .onConflictDoNothing()
          .returning();
        if (!a) throw new AppError(409, 'conflict', 'A staff account with this email already exists.');
        const roleRows = await tx
          .select({ roleId: staffInvitationRoles.roleId })
          .from(staffInvitationRoles)
          .where(eq(staffInvitationRoles.invitationId, inv.id));
        if (roleRows.length)
          await tx
            .insert(staffAccountRoles)
            .values(roleRows.map((r) => ({ staffAccountId: a.id, roleId: r.roleId })));
        await audit(tx, ctx, req, {
          actor: { type: 'staff', id: a.id },
          action: 'staff.invitation_accepted',
          subject: { type: 'staff_account', id: a.id },
          data: { invitationId: inv.id, invitedBy: inv.invitedByStaffId },
        });
        // The invitation (mailbox proof, 72 h) is the binding: enrolment follows on the same screen.
        if (req.auth) await deleteSession(tx, 'staff', req.auth.sessionId);
        return { a, session: await createSession(tx, ctx, req, 'staff', a.id, { enrol: true }) };
      });
      if (!created) throw invalidToken();
      return enrolmentStarted(res, created.a, created.session);
    },
  });

  api.route({
    method: 'post',
    path: '/api/v1/admin/auth/enrolment/start',
    access: 'public',
    tag: 'Staff auth',
    summary:
      'Open an MFA enrolment link (single use, 15 minutes): an enrolment session that only MFA set-up accepts',
    before: [enrolLimit],
    body: tokenBody,
    response: { description: 'Enrolment session; set up the authenticator next', schema: staffSession },
    handler: async ({ body, req, res }) => {
      const started = await db.transaction(async (tx) => {
        const [t] = await tx
          .select({ staffAccountId: staffTokens.staffAccountId })
          .from(staffTokens)
          .where(and(eq(staffTokens.tokenHash, sha256(body.token)), eq(staffTokens.purpose, 'mfa_enrol')));
        if (!t) return null;
        // Lock first, then consume: a reset or a newer link that committed meanwhile has deleted this token.
        const a = await lockStaff(tx, t.staffAccountId);
        const id = await consumeToken(tx, 'staff', body.token, 'mfa_enrol');
        if (!id || !a || a.status !== 'active' || a.mfaEnrolledAt) return null;
        await tx
          .delete(staffSessions)
          .where(and(eq(staffSessions.staffAccountId, a.id), eq(staffSessions.purpose, 'enrol')));
        if (req.auth) await deleteSession(tx, 'staff', req.auth.sessionId);
        await audit(tx, ctx, req, {
          actor: { type: 'staff', id: a.id },
          action: 'staff.mfa_enrolment_started',
          subject: { type: 'staff_account', id: a.id },
        });
        return { a, session: await createSession(tx, ctx, req, 'staff', a.id, { enrol: true }) };
      });
      if (!started) throw invalidToken();
      return enrolmentStarted(res, started.a, started.session);
    },
  });

  function enrolmentStarted(
    res: Parameters<typeof setSessionCookie>[1],
    a: typeof staffAccounts.$inferSelect,
    s: Awaited<ReturnType<typeof createSession>>,
  ) {
    setSessionCookie(ctx, res, 'staff', s.token, s.absoluteExpiresAt);
    return {
      data: {
        staff: { ...a, isAdmin: false, permissions: [] },
        mfa: 'enroll' as const,
        csrfToken: s.csrfToken,
        expiresAt: expiryOf(s),
      },
    };
  }
}
