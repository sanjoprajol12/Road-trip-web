import { and, eq, ne, sql } from 'drizzle-orm';
import type { Request, RequestHandler, Response } from 'express';
import { hashIp } from '../../common/audit/audit.js';
import { GUEST } from '../../common/authz/identity.js';
import { isPermission, type Permission } from '../../common/authz/permissions.js';
import { AppError } from '../../common/errors.js';
import type { AppContext } from '../../context.js';
import type { Db } from '../../database/client.js';
import {
  riderSessions,
  rolePermissions,
  roles,
  staffAccountRoles,
  staffAccounts,
  staffSessions,
  users,
} from './auth.tables.js';
import { csrfFor, randomToken, safeEqual, sha256 } from './crypto.js';

// Session policy (Q-27, decided 2026-11-29; SECURITY_ARCHITECTURE §2.2). Server-side sessions (TD-06).
const MIN = 60_000;
export const SESSION_POLICY = {
  rider: { cookie: 'mrn_session', path: '/', idleMs: 30 * MIN, absoluteMs: 30 * 24 * 60 * MIN },
  staff: { cookie: 'mrn_staff_session', path: '/api/v1/admin', idleMs: 15 * MIN, absoluteMs: 8 * 60 * MIN },
} as const;
/** A staff session waiting for its second factor lives at most this long. */
export const STAFF_MFA_PENDING_MS = 10 * MIN;
/** A staff enrolment session (from an enrolment link or an invitation) lives at most this long. */
export const STAFF_ENROL_MS = 15 * MIN;

export type Audience = keyof typeof SESSION_POLICY;

const ADMIN_PREFIX = '/api/v1/admin';
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export const audienceOf = (path: string): Audience =>
  path === ADMIN_PREFIX || path.startsWith(`${ADMIN_PREFIX}/`) ? 'staff' : 'rider';

function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

function cookieOptions(ctx: AppContext, audience: Audience) {
  return {
    httpOnly: true,
    secure: ctx.secureCookies,
    // Strict: the web apps call the API with same-origin fetch, so no cross-site request ever needs it.
    sameSite: 'strict' as const,
    path: SESSION_POLICY[audience].path,
  };
}

export function setSessionCookie(
  ctx: AppContext,
  res: Response,
  audience: Audience,
  token: string,
  expires: Date,
) {
  res.cookie(SESSION_POLICY[audience].cookie, token, { ...cookieOptions(ctx, audience), expires });
}

export function clearSessionCookie(ctx: AppContext, res: Response, audience: Audience) {
  res.clearCookie(SESSION_POLICY[audience].cookie, cookieOptions(ctx, audience));
}

export interface NewSession {
  token: string;
  csrfToken: string;
  idleExpiresAt: Date;
  absoluteExpiresAt: Date;
}

/** A brand-new session id every time (no fixation). The caller sets the cookie. */
export async function createSession(
  db: Db,
  ctx: AppContext,
  req: Request,
  audience: Audience,
  accountId: string,
  opts: { mfaVerified?: boolean; confirmed?: boolean; absoluteExpiresAt?: Date; enrol?: boolean } = {},
): Promise<NewSession> {
  const policy = SESSION_POLICY[audience];
  const now = Date.now();
  const token = randomToken();
  const pendingMfa = audience === 'staff' && !opts.mfaVerified;
  const shortMs = opts.enrol ? STAFF_ENROL_MS : STAFF_MFA_PENDING_MS;
  const absolute = opts.absoluteExpiresAt ?? new Date(now + (pendingMfa ? shortMs : policy.absoluteMs));
  const row = {
    id: sha256(token),
    idleExpiresAt: new Date(Math.min(now + policy.idleMs, absolute.getTime())),
    absoluteExpiresAt: absolute,
    confirmedAt: opts.confirmed ? new Date(now) : null,
    userAgent: req.get('user-agent')?.slice(0, 300) ?? null,
    ipHmac: req.ip ? hashIp(req.ip, ctx.ipSecret) : null,
  };
  if (audience === 'rider') await db.insert(riderSessions).values({ ...row, userId: accountId });
  else
    await db.insert(staffSessions).values({
      ...row,
      staffAccountId: accountId,
      mfaVerifiedAt: opts.mfaVerified ? new Date(now) : null,
      purpose: opts.enrol ? 'enrol' : 'sign_in',
    });
  return { token, csrfToken: csrfFor(token), idleExpiresAt: row.idleExpiresAt, absoluteExpiresAt: absolute };
}

/** Ends every session of an account, or every one except `keepId` ("sign out other devices"). */
export async function revokeSessions(db: Db, audience: Audience, accountId: string, keepId?: string) {
  if (audience === 'rider')
    await db
      .delete(riderSessions)
      .where(and(eq(riderSessions.userId, accountId), keepId ? ne(riderSessions.id, keepId) : undefined));
  else
    await db
      .delete(staffSessions)
      .where(
        and(eq(staffSessions.staffAccountId, accountId), keepId ? ne(staffSessions.id, keepId) : undefined),
      );
}

export async function deleteSession(db: Db, audience: Audience, sessionId: string) {
  const table = audience === 'rider' ? riderSessions : staffSessions;
  await db.delete(table).where(eq(table.id, sessionId));
}

/** Replaces the current session with a fresh id (after sign-in steps and privilege changes). */
export async function rotateSession(
  db: Db,
  ctx: AppContext,
  req: Request,
  res: Response,
  opts: { mfaVerified?: boolean; confirmed?: boolean } = {},
): Promise<NewSession> {
  const auth = req.auth!;
  await deleteSession(db, auth.audience, auth.sessionId);
  const keepAbsolute = auth.audience === 'rider' || auth.mfaVerified;
  const next = await createSession(db, ctx, req, auth.audience, auth.accountId, {
    mfaVerified: opts.mfaVerified ?? auth.mfaVerified,
    confirmed: opts.confirmed ?? false,
    // Rotation never extends the absolute lifetime, except leaving the short MFA-pending window.
    ...(keepAbsolute && { absoluteExpiresAt: auth.absoluteExpiresAt }),
  });
  setSessionCookie(ctx, res, auth.audience, next.token, next.absoluteExpiresAt);
  return next;
}

export async function staffPermissions(db: Db, staffId: string) {
  const rows = await db
    .select({ slug: roles.slug, key: rolePermissions.permissionKey })
    .from(staffAccountRoles)
    .innerJoin(roles, eq(roles.id, staffAccountRoles.roleId))
    .leftJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
    .where(eq(staffAccountRoles.staffAccountId, staffId));
  const permissions = new Set<Permission>();
  for (const r of rows) if (r.key && isPermission(r.key)) permissions.add(r.key);
  return { isAdmin: rows.some((r) => r.slug === 'admin'), permissions };
}

/**
 * Reads the session cookie of the path's audience only (SECURITY_ARCHITECTURE §2.1): `/api/v1/admin/*`
 * reads the staff cookie and table, everything else the rider ones. Checks idle and absolute expiry and the
 * account status on every request, so suspension and revocation apply on the next request (G18).
 */
export function sessionMiddleware(ctx: AppContext): RequestHandler {
  const { db } = ctx.database;
  return async (req, res, next) => {
    req.identity = GUEST;
    if (!req.path.startsWith('/api/')) return next();
    // Anything that depends on a session must never be cached by a browser or proxy.
    res.set('Cache-Control', 'no-store');
    const audience = audienceOf(req.path);
    const policy = SESSION_POLICY[audience];
    const token = readCookie(req, policy.cookie);
    if (!token) return next();
    const id = sha256(token);
    const now = Date.now();

    if (audience === 'rider') {
      const [row] = await db
        .select({ s: riderSessions, u: { status: users.status, emailVerifiedAt: users.emailVerifiedAt } })
        .from(riderSessions)
        .innerJoin(users, eq(users.id, riderSessions.userId))
        .where(eq(riderSessions.id, id));
      if (!row || row.u.status === 'deactivated' || expired(row.s, now)) return endSession(row?.s.id);
      const riderIdle = await touch(riderSessions, row.s);
      req.identity = {
        kind: 'rider',
        userId: row.s.userId,
        emailVerified: row.u.emailVerifiedAt !== null,
        emailCheckWaived: ctx.riderEmailVerification === 'local-demo',
        active: row.u.status === 'active',
      };
      req.auth = authOf(
        'rider',
        row.s.userId,
        { ...row.s, idleExpiresAt: riderIdle },
        token,
        true,
        'sign_in',
      );
    } else {
      const [row] = await db
        .select({ s: staffSessions, status: staffAccounts.status })
        .from(staffSessions)
        .innerJoin(staffAccounts, eq(staffAccounts.id, staffSessions.staffAccountId))
        .where(eq(staffSessions.id, id));
      if (!row || row.status !== 'active' || expired(row.s, now)) return endSession(row?.s.id);
      const staffIdle = await touch(staffSessions, row.s);
      const mfaVerified = row.s.mfaVerifiedAt !== null;
      const { isAdmin, permissions } = await staffPermissions(db, row.s.staffAccountId);
      req.identity = { kind: 'staff', staffId: row.s.staffAccountId, isAdmin, permissions, mfaVerified };
      req.auth = authOf(
        'staff',
        row.s.staffAccountId,
        { ...row.s, idleExpiresAt: staffIdle },
        token,
        mfaVerified,
        row.s.purpose === 'enrol' ? 'enrol' : 'sign_in',
      );
    }
    next();

    async function endSession(sessionId?: string) {
      if (sessionId) await deleteSession(db, audience, sessionId);
      clearSessionCookie(ctx, res, audience);
      next();
    }
    // Slide the idle expiry, at most once a minute, never past the absolute expiry (which never moves).
    // Returns the idle expiry in force after this request.
    async function touch(
      table: typeof riderSessions | typeof staffSessions,
      s: { id: string; idleExpiresAt: Date; absoluteExpiresAt: Date },
    ): Promise<Date> {
      if (s.idleExpiresAt.getTime() - now > policy.idleMs - MIN) return s.idleExpiresAt;
      const idle = new Date(Math.min(now + policy.idleMs, s.absoluteExpiresAt.getTime()));
      // A session still waiting for MFA (or an enrolment session) does not slide.
      if (audience === 'staff' && !(s as { mfaVerifiedAt?: Date | null }).mfaVerifiedAt)
        return s.idleExpiresAt;
      await db
        .update(table)
        .set({ idleExpiresAt: idle, lastSeenAt: new Date(now) })
        .where(eq(table.id, s.id));
      return idle;
    }
  };
}

const expired = (s: { idleExpiresAt: Date; absoluteExpiresAt: Date }, now: number) =>
  s.idleExpiresAt.getTime() <= now || s.absoluteExpiresAt.getTime() <= now;

function authOf(
  audience: Audience,
  accountId: string,
  s: { id: string; idleExpiresAt: Date; absoluteExpiresAt: Date; confirmedAt: Date | null },
  token: string,
  mfaVerified: boolean,
  purpose: 'sign_in' | 'enrol',
) {
  return {
    audience,
    accountId,
    sessionId: s.id,
    csrfToken: csrfFor(token),
    idleExpiresAt: s.idleExpiresAt,
    absoluteExpiresAt: s.absoluteExpiresAt,
    confirmedAt: s.confirmedAt,
    mfaVerified,
    purpose,
  };
}

/**
 * CSRF layer 2 (TD-09): a state-changing request made with a session must carry `X-CSRF-Token`, equal to
 * the token derived from that session. Requests without a session (sign-in, reset) rely on the origin check
 * and rate limits; they can do nothing that needs a session.
 */
export const csrfCheck: RequestHandler = (req, _res, next) => {
  if (!UNSAFE.has(req.method) || !req.auth) return next();
  const sent = req.get('x-csrf-token') ?? '';
  if (safeEqual(sent, req.auth.csrfToken)) return next();
  next(
    new AppError(403, 'csrf_failed', 'Your session token is missing or out of date. Please reload the page.'),
  );
};

/** Sessions of an account, newest first, for "where you are signed in". */
export async function listSessions(db: Db, audience: Audience, accountId: string) {
  const t = audience === 'rider' ? riderSessions : staffSessions;
  const owner = audience === 'rider' ? riderSessions.userId : staffSessions.staffAccountId;
  return db
    .select({ id: t.id, createdAt: t.createdAt, lastSeenAt: t.lastSeenAt, userAgent: t.userAgent })
    .from(t)
    .where(and(eq(owner, accountId), sql`${t.absoluteExpiresAt} > now()`, sql`${t.idleExpiresAt} > now()`))
    .orderBy(sql`${t.lastSeenAt} desc`);
}
