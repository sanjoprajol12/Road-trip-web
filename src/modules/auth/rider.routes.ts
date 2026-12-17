import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { AppError, NotFoundError } from '../../common/errors.js';
import type { AppContext } from '../../context.js';
import type { ApiRegistry } from '../../http/api.js';
import { readSettings } from '../settings/settings.js';
import { loginEvents, riderSessions, users } from './auth.tables.js';
import { authLimiters } from './limits.js';
import { LOCALES, mailText, type Locale } from './messages.js';
import { burnPasswordCheck, hashPassword, passwordInput, verifyPassword } from './password.js';
import {
  clearSessionCookie,
  createSession,
  deleteSession,
  listSessions,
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

// Rider authentication and account (API_DESIGN §5 S1; J2–J4, G2, G18, SA-1, SA-5).

const rider = z
  .object({
    id: z.uuid(),
    email: z.string(),
    displayName: z.string(),
    username: z.string().nullable(),
    emailVerified: z.boolean(),
    status: z.enum(['active', 'suspended', 'deactivated']),
    locale: z.enum(['en', 'ne']),
  })
  .meta({ id: 'RiderSelf' });
const sessionState = z
  .object({ data: z.object({ rider: rider.nullable(), csrfToken: z.string().nullable() }) })
  .meta({ id: 'RiderSessionState' });
const accepted = z
  .object({ data: z.object({ status: z.literal('check_email') }) })
  .meta({ id: 'CheckEmail' });
// `sign_in_now` only in the local demo mode (RIDER_EMAIL_VERIFICATION_MODE): no confirmation email is sent.
const registerAccepted = z
  .object({ data: z.object({ status: z.enum(['check_email', 'sign_in_now']) }) })
  .meta({ id: 'RegisterAccepted' });
const checkEmail = { data: { status: 'check_email' as const } };
const done = z.object({ data: z.object({ status: z.literal('ok') }) }).meta({ id: 'Ok' });
const csrfOnly = z.object({ data: z.object({ csrfToken: z.string() }) }).meta({ id: 'CsrfToken' });
const profile = z
  .object({
    data: z.object({
      displayName: z.string(),
      username: z.string().nullable(),
      homeCity: z.string().nullable(),
      bio: z.string().nullable(),
      locale: z.enum(['en', 'ne']),
    }),
  })
  .meta({ id: 'RiderProfile' });
const publicProfile = z
  .object({
    data: z.object({
      displayName: z.string(),
      username: z.string(),
      homeCity: z.string().nullable(),
      bio: z.string().nullable(),
      joinedMonth: z.string().regex(/^\d{4}-\d{2}$/),
    }),
  })
  .meta({ id: 'PublicRiderProfile' });
const usernameFormat = /^[a-z0-9_]{3,30}$/;
const sessionsList = z
  .object({
    data: z.array(
      z.object({
        id: z.string(),
        current: z.boolean(),
        createdAt: z.date(),
        lastSeenAt: z.date(),
        userAgent: z.string().nullable(),
      }),
    ),
  })
  .meta({ id: 'SessionList' });
const loginActivity = z
  .object({
    data: z.array(z.object({ occurredAt: z.date(), outcome: z.string(), userAgent: z.string().nullable() })),
  })
  .meta({ id: 'LoginActivity' });

type UserRow = typeof users.$inferSelect;
const riderOut = (u: UserRow) => ({
  ...u,
  emailVerified: u.emailVerifiedAt !== null,
  locale: u.locale as Locale,
});
const ok = { data: { status: 'ok' as const } };

export function registerRiderAuth(api: ApiRegistry, ctx: AppContext) {
  const { db } = ctx.database;
  const limit = authLimiters(ctx);
  const loginLimit = limit.login('rider');
  const recoveryLimit = limit.recovery('rider');
  const confirmLimit = limit.secondFactor('rider-confirm');
  const link = (path: string, token: string) => `${ctx.appUrl}${path}#token=${encodeURIComponent(token)}`;
  const mail = (to: string, m: { subject: string; text: string }) => ctx.sendMail({ to, ...m });
  const loadUser = async (id: string) => (await db.select().from(users).where(eq(users.id, id)))[0]!;
  const demo = ctx.riderEmailVerification === 'local-demo';
  // One answer for new and existing emails in either mode, so registration never reveals an account (J2).
  const registered = { data: { status: demo ? ('sign_in_now' as const) : ('check_email' as const) } };

  api.route({
    method: 'get',
    path: '/api/v1/auth/session',
    access: 'public',
    tag: 'Rider auth',
    summary: 'The signed-in rider (or null) and the CSRF token for state-changing requests',
    response: { description: 'Session state', schema: sessionState },
    handler: async ({ req }) => {
      if (req.identity.kind !== 'rider') return { data: { rider: null, csrfToken: null } };
      return {
        data: { rider: riderOut(await loadUser(req.identity.userId)), csrfToken: req.auth!.csrfToken },
      };
    },
  });

  api.route({
    method: 'post',
    path: '/api/v1/auth/register',
    access: 'public',
    tag: 'Rider auth',
    summary: 'Create a rider account. The same answer whether or not the email is registered (J2)',
    before: [limit.register],
    // Unknown fields (role, status, emailVerifiedAt…) are stripped by the schema, never stored (SA-5).
    body: z.object({
      displayName: z.string().trim().min(2).max(60),
      email: emailSchema,
      password: z.string().max(1024),
      locale: z.enum(LOCALES as [Locale, ...Locale[]]).default('en'),
    }),
    response: {
      status: 202,
      description: 'Check your email, or sign in (local demo)',
      schema: registerAccepted,
    },
    handler: async ({ body }) => {
      if (!(await readSettings(db, 'registration')).open) {
        throw new AppError(403, 'registration_closed', 'Registration is currently closed.');
      }
      await acceptNewPassword(ctx, body.password);
      // Hash in both branches, so the answer takes the same time whether or not the account exists.
      const passwordHash = await hashPassword(body.password);
      const [existing] = await db.select().from(users).where(eq(users.email, body.email));
      if (existing) {
        const token = await issueToken(db, 'rider', existing.id, 'password_reset');
        await mail(
          existing.email,
          mailText(existing.locale as Locale, 'alreadyRegistered', link('/reset-password', token)),
        );
        return registered;
      }
      const token = await db.transaction(async (tx) => {
        const [u] = await tx
          .insert(users)
          .values({ email: body.email, passwordHash, displayName: body.displayName, locale: body.locale })
          .onConflictDoNothing()
          .returning();
        if (!u) return null; // registered concurrently: same answer
        // Local demo: no confirmation link; the account stays unconfirmed (email_verified_at null).
        return demo ? null : issueToken(tx, 'rider', u.id, 'email_verify');
      });
      if (token) await mail(body.email, mailText(body.locale, 'verifyEmail', link('/verify-email', token)));
      return registered;
    },
  });

  api.route({
    method: 'post',
    path: '/api/v1/auth/login',
    access: 'public',
    tag: 'Rider auth',
    summary: 'Sign in as a rider. Unknown email and wrong password give the same answer',
    before: [loginLimit],
    body: z.object({ email: emailSchema, password: passwordInput }),
    response: { description: 'Signed in', schema: sessionState },
    handler: async ({ body, req, res }) => {
      const [u] = await db.select().from(users).where(eq(users.email, body.email));
      if (!u) await burnPasswordCheck(body.password);
      if (!u || !(await verifyPassword(u.passwordHash, body.password))) {
        await recordLogin(db, ctx, req, 'rider', u?.id ?? null, 'bad_credentials');
        throw new AppError(401, 'invalid_credentials', 'The email or password is not correct.');
      }
      if (u.status === 'deactivated') {
        await recordLogin(db, ctx, req, 'rider', u.id, 'account_inactive');
        throw new AppError(403, 'account_deactivated', 'This account has been deactivated.');
      }
      // A suspended rider may sign in to read and manage their account; writes answer 403 (G2, G18).
      if (req.auth) await deleteSession(db, 'rider', req.auth.sessionId);
      const s = await createSession(db, ctx, req, 'rider', u.id, { confirmed: true });
      await recordLogin(db, ctx, req, 'rider', u.id, 'success');
      setSessionCookie(ctx, res, 'rider', s.token, s.absoluteExpiresAt);
      return { data: { rider: riderOut(u), csrfToken: s.csrfToken } };
    },
  });

  api.route({
    method: 'post',
    path: '/api/v1/auth/logout',
    access: 'rider',
    tag: 'Rider auth',
    summary: 'Sign out of this device',
    handler: async ({ req, res }) => {
      await deleteSession(db, 'rider', req.auth!.sessionId);
      clearSessionCookie(ctx, res, 'rider');
      res.status(204).end();
    },
  });

  api.route({
    method: 'post',
    path: '/api/v1/auth/email/verify',
    access: 'public',
    tag: 'Rider auth',
    summary: 'Confirm the email address with the token from the email',
    body: tokenBody,
    response: { description: 'Confirmed', schema: done },
    handler: async ({ body, req, res }) => {
      const userId = await db.transaction(async (tx) => {
        const id = await consumeToken(tx, 'rider', body.token, 'email_verify');
        if (!id) return null;
        await tx
          .update(users)
          .set({ emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, now())`, updatedAt: sql`now()` })
          .where(eq(users.id, id));
        await audit(tx, ctx, req, {
          actor: { type: 'rider', id },
          action: 'rider.email_verified',
          subject: { type: 'user', id },
        });
        return id;
      });
      if (!userId) throw invalidToken();
      // Gaining write access is a privilege change: rotate this device's session if it is the same rider.
      if (req.auth?.accountId === userId) await rotateSession(db, ctx, req, res);
      return ok;
    },
  });

  api.route({
    method: 'post',
    path: '/api/v1/auth/email/resend',
    access: 'rider',
    tag: 'Rider auth',
    summary: 'Send a new confirmation email (voids the previous link)',
    before: [limit.secondFactor('rider-resend')],
    response: { status: 202, description: 'Check your email', schema: accepted },
    handler: async ({ req }) => {
      const u = await loadUser(req.auth!.accountId);
      if (!u.emailVerifiedAt) {
        const token = await issueToken(db, 'rider', u.id, 'email_verify');
        await mail(u.email, mailText(u.locale as Locale, 'verifyEmail', link('/verify-email', token)));
      }
      return checkEmail;
    },
  });

  api.route({
    method: 'post',
    path: '/api/v1/auth/password/forgot',
    access: 'public',
    tag: 'Rider auth',
    summary: 'Email a password reset link. The same answer whether or not the email is registered (J4)',
    before: [recoveryLimit],
    body: z.object({ email: emailSchema }),
    response: { status: 202, description: 'Check your email', schema: accepted },
    handler: async ({ body }) => {
      const [u] = await db.select().from(users).where(eq(users.email, body.email));
      if (u && u.status !== 'deactivated') {
        const token = await issueToken(db, 'rider', u.id, 'password_reset');
        await mail(u.email, mailText(u.locale as Locale, 'passwordReset', link('/reset-password', token)));
      }
      return checkEmail;
    },
  });

  api.route({
    method: 'post',
    path: '/api/v1/auth/password/reset',
    access: 'public',
    tag: 'Rider auth',
    summary: 'Choose a new password with a reset token (single use, 30 minutes). Every session ends',
    before: [limit.tokenLink('rider-reset')],
    body: z.object({ token: z.string().min(10).max(200), password: z.string().max(1024) }),
    response: { description: 'Password changed', schema: done },
    handler: async ({ body, req, res }) => {
      await acceptNewPassword(ctx, body.password);
      const passwordHash = await hashPassword(body.password);
      const u = await db.transaction(async (tx) => {
        const id = await consumeToken(tx, 'rider', body.token, 'password_reset');
        if (!id) return null;
        // Using the link proves control of the inbox, so it also confirms the email address.
        const [row] = await tx
          .update(users)
          .set({
            passwordHash,
            passwordChangedAt: sql`now()`,
            emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, now())`,
            updatedAt: sql`now()`,
          })
          .where(eq(users.id, id))
          .returning();
        await revokeSessions(tx, 'rider', id);
        await audit(tx, ctx, req, {
          actor: { type: 'rider', id },
          action: 'rider.password_reset',
          subject: { type: 'user', id },
        });
        return row!;
      });
      if (!u) throw invalidToken();
      clearSessionCookie(ctx, res, 'rider');
      await mail(u.email, mailText(u.locale as Locale, 'passwordChanged'));
      return ok;
    },
  });

  api.route({
    method: 'post',
    path: '/api/v1/auth/confirm-password',
    access: 'rider',
    tag: 'Rider auth',
    summary: 'Re-enter the password before a sensitive action (valid 10 minutes)',
    before: [confirmLimit],
    body: z.object({ password: passwordInput }),
    response: { description: 'Confirmed', schema: done },
    handler: async ({ body, req }) => {
      const u = await loadUser(req.auth!.accountId);
      if (!(await verifyPassword(u.passwordHash, body.password)))
        throw new AppError(401, 'invalid_credentials', 'The password is not correct.');
      await db
        .update(riderSessions)
        .set({ confirmedAt: sql`now()` })
        .where(eq(riderSessions.id, req.auth!.sessionId));
      return ok;
    },
  });

  api.route({
    method: 'put',
    path: '/api/v1/me/password',
    access: 'rider',
    tag: 'Rider account',
    summary: 'Change the password. Every other session ends and this one gets a new id',
    before: [confirmLimit],
    body: z.object({ currentPassword: passwordInput, newPassword: z.string().max(1024) }),
    response: { description: 'Changed; new CSRF token', schema: csrfOnly },
    handler: async ({ body, req, res }) => {
      const u = await loadUser(req.auth!.accountId);
      if (!(await verifyPassword(u.passwordHash, body.currentPassword)))
        throw new AppError(400, 'validation_failed', 'Some fields need attention.', {
          currentPassword: ['The current password is not correct.'],
        });
      await acceptNewPassword(ctx, body.newPassword, 'newPassword');
      const passwordHash = await hashPassword(body.newPassword);
      const s = await db.transaction(async (tx) => {
        await tx
          .update(users)
          .set({ passwordHash, passwordChangedAt: sql`now()`, updatedAt: sql`now()` })
          .where(eq(users.id, u.id));
        await revokeSessions(tx, 'rider', u.id);
        await audit(tx, ctx, req, {
          actor: { type: 'rider', id: u.id },
          action: 'rider.password_changed',
          subject: { type: 'user', id: u.id },
        });
        return createSession(tx, ctx, req, 'rider', u.id, { absoluteExpiresAt: req.auth!.absoluteExpiresAt });
      });
      setSessionCookie(ctx, res, 'rider', s.token, s.absoluteExpiresAt);
      await mail(u.email, mailText(u.locale as Locale, 'passwordChanged'));
      return { data: { csrfToken: s.csrfToken } };
    },
  });

  api.route({
    method: 'get',
    path: '/api/v1/me/sessions',
    access: 'rider',
    tag: 'Rider account',
    summary: 'Devices where this rider is signed in',
    response: { description: 'Sessions', schema: sessionsList },
    handler: async ({ req }) => {
      const rows = await listSessions(db, 'rider', req.auth!.accountId);
      return { data: rows.map((r) => ({ ...r, current: r.id === req.auth!.sessionId })) };
    },
  });

  api.route({
    method: 'delete',
    path: '/api/v1/me/sessions/others',
    access: 'rider',
    tag: 'Rider account',
    summary: 'Sign out every other device',
    handler: async ({ req, res }) => {
      await revokeSessions(db, 'rider', req.auth!.accountId, req.auth!.sessionId);
      await audit(db, ctx, req, {
        actor: { type: 'rider', id: req.auth!.accountId },
        action: 'rider.sessions_revoked',
        subject: { type: 'user', id: req.auth!.accountId },
        data: { scope: 'others' },
      });
      res.status(204).end();
    },
  });

  api.route({
    method: 'delete',
    path: '/api/v1/me/sessions/:id',
    access: 'rider',
    tag: 'Rider account',
    summary: 'Sign out one device (another rider’s session answers 404)',
    params: z.object({ id: z.string().regex(/^[0-9a-f]{64}$/) }),
    handler: async ({ params, req, res }) => {
      const gone = await db
        .delete(riderSessions)
        .where(and(eq(riderSessions.id, params.id), eq(riderSessions.userId, req.auth!.accountId)))
        .returning({ id: riderSessions.id });
      if (!gone.length) throw new NotFoundError();
      if (params.id === req.auth!.sessionId) clearSessionCookie(ctx, res, 'rider');
      res.status(204).end();
    },
  });

  api.route({
    method: 'get',
    path: '/api/v1/me/login-activity',
    access: 'rider',
    tag: 'Rider account',
    summary: 'The last 20 sign-in attempts on this account',
    response: { description: 'Sign-in history', schema: loginActivity },
    handler: async ({ req }) => ({
      data: await db
        .select({
          occurredAt: loginEvents.occurredAt,
          outcome: loginEvents.outcome,
          userAgent: loginEvents.userAgent,
        })
        .from(loginEvents)
        .where(and(eq(loginEvents.accountType, 'rider'), eq(loginEvents.accountId, req.auth!.accountId)))
        .orderBy(desc(loginEvents.occurredAt))
        .limit(20),
    }),
  });

  api.route({
    method: 'get',
    path: '/api/v1/riders/:username',
    access: 'public',
    tag: 'Rider account',
    summary: 'Public profile of an active rider',
    params: z.object({ username: z.string() }),
    response: { description: 'Public rider profile', schema: publicProfile },
    handler: async ({ params }) => {
      if (!usernameFormat.test(params.username)) throw new NotFoundError();
      const [user] = await db
        .select({
          displayName: users.displayName,
          homeCity: users.homeCity,
          bio: users.bio,
          joinedMonth: sql<string>`to_char(${users.createdAt} AT TIME ZONE 'Asia/Kathmandu', 'YYYY-MM')`,
        })
        .from(users)
        .where(and(eq(users.username, params.username), eq(users.status, 'active')))
        .limit(1);
      if (!user) throw new NotFoundError();
      return { data: { ...user, username: params.username } };
    },
  });

  api.route({
    method: 'get',
    path: '/api/v1/me/profile',
    access: 'rider',
    tag: 'Rider account',
    summary: 'This rider’s profile',
    response: { description: 'Profile', schema: profile },
    handler: async ({ req }) => {
      const u = await loadUser(req.auth!.accountId);
      return { data: { ...u, locale: u.locale as Locale } };
    },
  });

  api.route({
    method: 'patch',
    path: '/api/v1/me/profile',
    // G2 (ISSUE-004, owner 2026-12-04): the profile becomes public (S1.5), so only a confirmed, active rider
    // may change it. Reading it stays open to every signed-in rider.
    access: 'rider-write',
    tag: 'Rider account',
    summary: 'Update the profile (J3). The email is never shown publicly',
    body: z
      .object({
        displayName: z.string().trim().min(2).max(60),
        username: z.string().regex(usernameFormat, 'Use 3–30 lower-case letters, digits or _.').nullable(),
        homeCity: z.string().trim().max(80).nullable(),
        bio: z.string().trim().max(500).nullable(),
        locale: z.enum(LOCALES as [Locale, ...Locale[]]),
      })
      .partial(),
    response: { description: 'Profile', schema: profile },
    handler: async ({ body, req }) => {
      try {
        const [u] = await db
          .update(users)
          .set({ ...body, updatedAt: sql`now()` })
          .where(eq(users.id, req.auth!.accountId))
          .returning();
        return { data: { ...u!, locale: u!.locale as Locale } };
      } catch (err) {
        if ((err as { cause?: { code?: string } }).cause?.code === '23505')
          throw new AppError(409, 'conflict', 'Some fields need attention.', {
            username: ['This username is taken.'],
          });
        throw err;
      }
    },
  });
}
