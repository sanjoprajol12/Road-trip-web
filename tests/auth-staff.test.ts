import sharp from 'sharp';
import { randomUUID } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLogs } from '../src/common/audit/audit.table.js';
import { PERMISSION_MODULES, PERMISSIONS } from '../src/common/authz/permissions.js';
import { createStaffAccount, issueStaffEnrolmentLink, resetStaffMfa } from '../src/modules/admin/console.js';
import {
  loginEvents,
  roles,
  staffAccountRoles,
  staffAccounts,
  staffInvitations,
  staffRecoveryCodes,
  staffSessions,
  staffTokens,
  users,
} from '../src/modules/auth/auth.tables.js';
import {
  currentStep,
  decrypt,
  normaliseRecoveryCode,
  randomToken,
  sha256,
  totpAt,
} from '../src/modules/auth/crypto.js';
import { clearStaffMfa, issueEnrolmentToken, lockStaff } from '../src/modules/auth/enrolment.js';
import { issueToken } from '../src/modules/auth/support.js';
import {
  PASSWORD,
  browser,
  cookieOf,
  expireSessions,
  tokenFrom,
  totpFor,
  uniqueEmail,
} from './auth-helpers.js';
import { DEFAULT_AUTH_LIMITS } from '../src/context.js';
import { buildTestApp } from './helpers.js';

// This file shares one loopback client across 94 cases and can exceed 1,000 requests in a minute.
const { app, database, mails, env } = buildTestApp({ rateLimitPerMinute: 2000 });
const { db } = database;
afterAll(() => database.pool.end());

// Only this file creates staff, so the last-administrator rules can count administrators reliably.
beforeAll(async () => {
  await db.execute(sql`delete from staff_invitations`);
  await db.execute(sql`delete from staff_accounts`);
});

const secrets = new Map<string, string>();

async function newStaff(roleSlugs: string[], email = uniqueEmail('staff')) {
  return createStaffAccount(
    db,
    { email, name: 'Staff Member', password: PASSWORD, roleSlugs },
    env.IP_HMAC_SECRET,
  );
}

const enrolmentLink = (email: string) => issueStaffEnrolmentLink(db, email, env.IP_HMAC_SECRET);

/** Opens an enrolment link, sets up the authenticator and enables MFA in browser `b`. */
async function enrolWith(b: ReturnType<typeof browser>, staffId: string, token: string) {
  b.keep(await b.agent.post('/api/v1/admin/auth/enrolment/start').send({ token }).expect(200));
  const setup = await b.post('/api/v1/admin/auth/mfa/setup').expect(200);
  secrets.set(staffId, setup.body.data.secret);
  const code = await totpFor(db, staffId, setup.body.data.secret);
  return b.keep(await b.post('/api/v1/admin/auth/mfa/enable', { code }).expect(200));
}

/** Signs in through both steps (enrolling first, from a console link, if needed) and returns the browser. */
async function staffSignIn(account: { id: string; email: string }) {
  const b = browser(app);
  if (!secrets.has(account.id)) {
    await enrolWith(b, account.id, await enrolmentLink(account.email));
  } else {
    b.keep(
      await b.agent
        .post('/api/v1/admin/auth/login')
        .send({ email: account.email, password: PASSWORD })
        .expect(200),
    );
    const code = await totpFor(db, account.id, secrets.get(account.id)!);
    b.keep(await b.post('/api/v1/admin/auth/mfa/verify', { code }).expect(200));
  }
  return b;
}
const admin = async () => {
  const a = await newStaff(['admin']);
  return { a, b: await staffSignIn(a) };
};
const moderator = async () => {
  const a = await newStaff(['moderator']);
  return { a, b: await staffSignIn(a) };
};
async function rider() {
  const email = uniqueEmail('rider');
  await request(app)
    .post('/api/v1/auth/register')
    .send({ displayName: 'A Rider', email, password: PASSWORD })
    .expect(202);
  const [u] = await db.select().from(users).where(eq(users.email, email));
  return u!;
}
const roleId = async (slug: string) => (await db.select().from(roles).where(eq(roles.slug, slug)))[0]!.id;

describe('staff MFA (required, Q-27)', () => {
  it('enrols only from a set-up link; until then no staff route works', async () => {
    const a = await newStaff(['admin']);
    const b = browser(app);
    const login = b.keep(
      await b.agent
        .post('/api/v1/admin/auth/enrolment/start')
        .send({ token: await enrolmentLink(a.email) })
        .expect(200),
    );
    expect(login.body.data).toMatchObject({ mfa: 'enroll', staff: { permissions: [] } });
    const blocked = await b.get('/api/v1/admin/staff').expect(401);
    expect(blocked.body.error.code).toBe('mfa_required');
    await b.post('/api/v1/admin/auth/confirm-password', { password: PASSWORD }).expect(401);

    const setup = await b.post('/api/v1/admin/auth/mfa/setup').expect(200);
    expect(setup.body.data.otpauthUri).toMatch(/^otpauth:\/\/totp\/.+secret=[A-Z2-7]+&issuer=/);
    const [row] = await db.select().from(staffAccounts).where(eq(staffAccounts.id, a.id));
    expect(row!.mfaSecretEnc).not.toContain(setup.body.data.secret);
    expect(decrypt(row!.mfaSecretEnc!, env.MFA_ENCRYPTION_KEY)).toBe(setup.body.data.secret);

    await b.post('/api/v1/admin/auth/mfa/enable', { code: '000000' }).expect(401);
    const pendingCsrf = b.csrf;
    const enabled = b.keep(
      await b
        .post('/api/v1/admin/auth/mfa/enable', { code: totpAt(setup.body.data.secret, currentStep()) })
        .expect(200),
    );
    expect(enabled.body.data.recoveryCodes).toHaveLength(10);
    expect(b.csrf).not.toBe(pendingCsrf); // the session was rotated
    const list = await b.get('/api/v1/admin/staff').expect(200);
    const session = await b.get('/api/v1/admin/auth/session').expect(200);
    for (const body of [list.body, session.body, login.body])
      expect(JSON.stringify(body)).not.toMatch(/passwordHash|mfaSecretEnc|mfaLastStep|argon2/);
    const again = await b.post('/api/v1/admin/auth/mfa/setup').expect(403);
    expect(again.body.error.code).toBe('enrolment_session_required');
  });

  it('keeps an MFA-pending session short and gives a full session 15 min idle / 8 h absolute', async () => {
    const a = await newStaff(['moderator']);
    await staffSignIn(a);
    await db.delete(staffSessions).where(eq(staffSessions.staffAccountId, a.id));
    await request(app)
      .post('/api/v1/admin/auth/login')
      .send({ email: a.email, password: PASSWORD })
      .expect(200);
    const [pending] = await db.select().from(staffSessions).where(eq(staffSessions.staffAccountId, a.id));
    expect(pending!.absoluteExpiresAt.getTime() - pending!.createdAt.getTime()).toBeLessThanOrEqual(
      10 * 60_000 + 1000,
    );
    expect(pending!.mfaVerifiedAt).toBeNull();
    await db.delete(staffSessions).where(eq(staffSessions.staffAccountId, a.id));

    await staffSignIn(a);
    const [full] = await db.select().from(staffSessions).where(eq(staffSessions.staffAccountId, a.id));
    expect(Math.round((full!.idleExpiresAt.getTime() - full!.createdAt.getTime()) / 60_000)).toBe(15);
    expect(Math.round((full!.absoluteExpiresAt.getTime() - full!.createdAt.getTime()) / 3_600_000)).toBe(8);
  });

  it('verifies at later sign-ins, refuses a wrong code, and never accepts the same code twice', async () => {
    const a = await newStaff(['moderator']);
    await staffSignIn(a);
    const secret = secrets.get(a.id)!;
    const b = browser(app);
    b.keep(
      await b.agent.post('/api/v1/admin/auth/login').send({ email: a.email, password: PASSWORD }).expect(200),
    );
    const wrong = await b.post('/api/v1/admin/auth/mfa/verify', { code: '123456' }).expect(401);
    expect(wrong.body.error.code).toBe('invalid_code');
    const code = await totpFor(db, a.id, secret);
    b.keep(await b.post('/api/v1/admin/auth/mfa/verify', { code }).expect(200));

    const replay = browser(app);
    replay.keep(
      await replay.agent
        .post('/api/v1/admin/auth/login')
        .send({ email: a.email, password: PASSWORD })
        .expect(200),
    );
    await replay.post('/api/v1/admin/auth/mfa/verify', { code }).expect(401);
  });

  it('accepts each recovery code once', async () => {
    const a = await newStaff(['moderator']);
    const enabled = await enrolWith(browser(app), a.id, await enrolmentLink(a.email));
    const recoveryCode: string = enabled.body.data.recoveryCodes[0];

    const lost = browser(app);
    lost.keep(await lost.agent.post('/api/v1/admin/auth/login').send({ email: a.email, password: PASSWORD }));
    lost.keep(
      await lost
        .post('/api/v1/admin/auth/mfa/verify', { recoveryCode: recoveryCode.toUpperCase() })
        .expect(200),
    );
    await lost.get('/api/v1/admin/staff').expect(200);

    const again = browser(app);
    again.keep(
      await again.agent.post('/api/v1/admin/auth/login').send({ email: a.email, password: PASSWORD }),
    );
    await again.post('/api/v1/admin/auth/mfa/verify', { recoveryCode }).expect(401);
    const used = await db.select().from(auditLogs).where(eq(auditLogs.subjectId, a.id));
    expect(used.map((e) => e.action)).toContain('staff.mfa_recovery_code_used');
  });

  it('lets an administrator clear a lost authenticator; the person enrols again', async () => {
    const { b } = await admin();
    const target = await newStaff(['moderator']);
    const t = await staffSignIn(target);
    await b.post(`/api/v1/admin/staff/${target.id}/mfa/reset`).expect(200);
    await t.get('/api/v1/admin/staff').expect(401);
    const login = await request(app)
      .post('/api/v1/admin/auth/login')
      .send({ email: target.email, password: PASSWORD })
      .expect(403);
    expect(login.body.error.code).toBe('mfa_enrolment_required');
    secrets.delete(target.id);
    await staffSignIn(target);
  });
});

describe('rider local demo mode leaves staff MFA alone (RIDER_EMAIL_VERIFICATION_MODE)', () => {
  const demo = buildTestApp({ riderEmailVerification: 'local-demo' });
  afterAll(() => demo.database.pool.end());

  it('a password alone still reaches no staff route; the TOTP step is still required', async () => {
    const a = await newStaff(['moderator']);
    await staffSignIn(a); // enrols the authenticator once
    const b = browser(demo.app);
    const login = b.keep(
      await b.agent.post('/api/v1/admin/auth/login').send({ email: a.email, password: PASSWORD }).expect(200),
    );
    expect(login.body.data.mfa).toBe('verify');
    expect((await b.get('/api/v1/admin/staff').expect(401)).body.error.code).toBe('mfa_required');
    const code = await totpFor(db, a.id, secrets.get(a.id)!);
    b.keep(await b.post('/api/v1/admin/auth/mfa/verify', { code }).expect(200));
    await b.get('/api/v1/admin/riders').expect(200);
  });
});

describe('staff sessions', () => {
  it('uses its own cookie, scoped to /api/v1/admin, HttpOnly and SameSite=Strict', async () => {
    const a = await newStaff(['moderator']);
    await staffSignIn(a);
    const res = await request(app)
      .post('/api/v1/admin/auth/login')
      .send({ email: a.email, password: PASSWORD })
      .expect(200);
    const cookie = cookieOf(res, 'mrn_staff_session')!;
    expect(cookie).toMatch(/Path=\/api\/v1\/admin/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(cookieOf(res, 'mrn_session')).toBeUndefined();
  });

  it('never accepts a staff session on rider routes, or staff credentials at the rider sign-in', async () => {
    const { a, b } = await admin();
    const token = /mrn_staff_session=([^;]+)/.exec(
      await (async () => {
        const r = await request(app)
          .post('/api/v1/admin/auth/login')
          .send({ email: a.email, password: PASSWORD });
        return cookieOf(r, 'mrn_staff_session')!;
      })(),
    )![1]!;
    await request(app).get('/api/v1/me/profile').set('Cookie', `mrn_session=${token}`).expect(401);
    await request(app).post('/api/v1/auth/login').send({ email: a.email, password: PASSWORD }).expect(401);
    await b.get('/api/v1/me/profile').expect(401);
  });

  it('ends after the idle timeout and the absolute lifetime', async () => {
    for (const column of ['idle', 'absolute'] as const) {
      const { a, b } = await moderator();
      await expireSessions(db, 'staff', a.id, column);
      await b.get('/api/v1/admin/staff').expect(401);
      expect((await b.get('/api/v1/admin/auth/session')).body.data.staff).toBeNull();
    }
  });

  it('logs out, and changing the password ends every other staff session', async () => {
    const { a, b } = await moderator();
    const other = await staffSignIn(a);
    b.keep(
      await b
        .put('/api/v1/admin/auth/password', {
          currentPassword: PASSWORD,
          newPassword: 'a new staff passphrase',
        })
        .expect(200),
    );
    await other.get('/api/v1/admin/staff').expect(401);
    await b.get('/api/v1/admin/staff').expect(200);
    await b.post('/api/v1/admin/auth/logout').expect(204);
    await b.get('/api/v1/admin/staff').expect(401);
  });

  it('needs the CSRF token for staff state changes', async () => {
    const { b } = await moderator();
    const res = await b.agent.post('/api/v1/admin/auth/logout').expect(403);
    expect(res.body.error.code).toBe('csrf_failed');
  });

  it('gives suspended or deactivated staff the same answer as a wrong password', async () => {
    const a = await newStaff(['moderator']);
    await db.update(staffAccounts).set({ status: 'suspended' }).where(eq(staffAccounts.id, a.id));
    const res = await request(app)
      .post('/api/v1/admin/auth/login')
      .send({ email: a.email, password: PASSWORD })
      .expect(401);
    expect(res.body.error.code).toBe('invalid_credentials');
  });
});

describe('staff password reset (SA-9)', () => {
  it('sends a link to the staff portal, resets once, ends sessions, and keeps MFA', async () => {
    const { a, b } = await moderator();
    await request(app).post('/api/v1/admin/auth/password/forgot').send({ email: a.email }).expect(202);
    const token = tokenFrom(mails, a.email, 'http://localhost:5274/reset-password');
    await request(app)
      .post('/api/v1/auth/password/reset')
      .send({ token, password: 'a new staff passphrase' })
      .expect(400); // rider endpoint
    await request(app)
      .post('/api/v1/admin/auth/password/reset')
      .send({ token, password: 'a new staff passphrase' })
      .expect(200);
    await b.get('/api/v1/admin/staff').expect(401);
    await request(app)
      .post('/api/v1/admin/auth/password/reset')
      .send({ token, password: 'a third staff passphrase' })
      .expect(400);
    const login = await request(app)
      .post('/api/v1/admin/auth/login')
      .send({ email: a.email, password: 'a new staff passphrase' })
      .expect(200);
    expect(login.body.data.mfa).toBe('verify');
  });

  it('never accepts a rider reset token at the staff endpoint', async () => {
    const u = await rider();
    await request(app).post('/api/v1/auth/password/forgot').send({ email: u.email }).expect(202);
    const token = tokenFrom(mails, u.email, '/reset-password');
    await request(app)
      .post('/api/v1/admin/auth/password/reset')
      .send({ token, password: 'a new staff passphrase' })
      .expect(400);
  });

  it('lets an authorised colleague send a reset link without ever seeing the password (P6)', async () => {
    const { b } = await admin();
    const target = await newStaff(['moderator']);
    await b.post(`/api/v1/admin/staff/${target.id}/password-reset`).expect(202);
    expect(tokenFrom(mails, target.email, '/reset-password')).toBeTruthy();
  });
});

describe('invitations (SA-3, P4)', () => {
  it('invites with a recent password, accepts once, and grants the invited roles', async () => {
    const { a, b } = await admin();
    await db.update(staffSessions).set({ confirmedAt: null }).where(eq(staffSessions.staffAccountId, a.id));
    const email = uniqueEmail('invitee');
    const body = { email, name: 'New Moderator', roleIds: [await roleId('moderator')] };
    const stale = await b.post('/api/v1/admin/staff/invitations', body).expect(403);
    expect(stale.body.error.code).toBe('password_confirmation_required');
    await b.post('/api/v1/admin/auth/confirm-password', { password: PASSWORD }).expect(200);
    await b.post('/api/v1/admin/staff/invitations', body).expect(201);

    const token = tokenFrom(mails, email, 'http://localhost:5274/accept-invitation');
    await request(app)
      .post('/api/v1/admin/auth/invitations/accept')
      .send({ token, name: 'New Moderator', password: 'short' })
      .expect(400);
    await request(app)
      .post('/api/v1/admin/auth/invitations/accept')
      .send({ token, name: 'New Moderator', password: PASSWORD })
      .expect(201);
    await request(app)
      .post('/api/v1/admin/auth/invitations/accept')
      .send({ token, name: 'Again', password: PASSWORD })
      .expect(400);

    const [created] = await db.select().from(staffAccounts).where(eq(staffAccounts.email, email));
    const s = await staffSignIn(created!);
    const state = await s.get('/api/v1/admin/auth/session').expect(200);
    expect(state.body.data.staff.permissions).toContain('users.suspend');
    expect(state.body.data.staff.isAdmin).toBe(false);
  });

  it('refuses an expired invitation', async () => {
    const { b } = await admin();
    const email = uniqueEmail('late');
    await b.post('/api/v1/admin/staff/invitations', { email, name: 'Late Person' }).expect(201);
    await db.execute(
      sql`update staff_invitations set expires_at = now() - interval '1 second' where email = ${email}`,
    );
    const token = tokenFrom(mails, email, '/accept-invitation');
    await request(app)
      .post('/api/v1/admin/auth/invitations/accept')
      .send({ token, name: 'Late Person', password: PASSWORD })
      .expect(400);
  });

  it('never lets anyone grant what they do not hold', async () => {
    const { a: modAccount, b: mod } = await moderator();
    // A moderator who may invite still cannot hand out the admin role or permissions outside their own.
    const inviter = await db
      .insert(roles)
      .values({ slug: `inviter_${Date.now() % 1e9}`, name: 'Inviter' })
      .returning();
    await db.execute(sql`insert into role_permissions values (${inviter[0]!.id}, 'users.invite')`);
    await db.execute(sql`insert into staff_account_roles values (${modAccount.id}, ${inviter[0]!.id})`);
    const adminRole = await roleId('admin');
    const res = await mod
      .post('/api/v1/admin/staff/invitations', {
        email: uniqueEmail('x'),
        name: 'Escalation',
        roleIds: [adminRole],
      })
      .expect(403);
    expect(res.body.error.code).toBe('forbidden');
  });

  it('has no public staff registration route (SA-4)', async () => {
    await request(app)
      .post('/api/v1/admin/auth/register')
      .send({ email: uniqueEmail('x'), password: PASSWORD })
      .expect(404);
    await request(app)
      .post('/api/v1/admin/staff')
      .send({ email: uniqueEmail('x'), password: PASSWORD })
      .expect(404);
  });
});

describe('roles and status (P2, P5, P7, P8, G16, G20)', () => {
  it('changes roles, ends the target’s sessions, and audits before and after', async () => {
    const { b } = await admin();
    const target = await newStaff(['moderator']);
    const t = await staffSignIn(target);
    await b.put(`/api/v1/admin/staff/${target.id}/roles`, { roleIds: [] }).expect(200);
    await t.get('/api/v1/admin/staff').expect(401);
    const t2 = await staffSignIn(target);
    await t2.get('/api/v1/admin/staff').expect(403);
    const [entry] = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.subjectId, target.id))
      .orderBy(sql`id desc`)
      .limit(1);
    expect(entry).toMatchObject({
      action: 'staff.roles_changed',
      data: { before: ['moderator'], after: [] },
    });
  });

  it('never acts on your own account', async () => {
    const { a, b } = await admin();
    const res = await b
      .patch(`/api/v1/admin/staff/${a.id}/status`, { status: 'suspended', reason: 'testing self' })
      .expect(422);
    expect(res.body.error.code).toBe('business_rule');
    await b.put(`/api/v1/admin/staff/${a.id}/roles`, { roleIds: [] }).expect(422);
  });

  it('keeps the last active administrator, even under concurrent changes', async () => {
    // Fresh start: exactly two active administrators.
    await db.execute(sql`delete from staff_invitations`);
    await db.execute(sql`delete from staff_accounts`);
    const one = await admin();
    const two = await admin();
    const results = await Promise.all([
      one.b.patch(`/api/v1/admin/staff/${two.a.id}/status`, { status: 'suspended', reason: 'race one' }),
      two.b.patch(`/api/v1/admin/staff/${one.a.id}/status`, { status: 'suspended', reason: 'race two' }),
    ]);
    // One wins; the loser is either refused (last admin) or already signed out by the winner's suspension.
    expect(results.map((r) => r.status).filter((s) => s === 200)).toHaveLength(1);
    const { rows } = await db.execute(sql`
      select count(*)::int as n from staff_accounts sa join staff_account_roles sar on sar.staff_account_id = sa.id
      join roles r on r.id = sar.role_id where r.slug = 'admin' and sa.status = 'active'`);
    expect(rows[0]).toEqual({ n: 1 });
  });

  it('refuses to suspend the last administrator and lets only administrators remove the admin role', async () => {
    await db.execute(sql`delete from staff_invitations`);
    await db.execute(sql`delete from staff_accounts`);
    const boss = await admin();
    const managerRole = await db
      .insert(roles)
      .values({ slug: `manager_${Date.now() % 1e9}`, name: 'Manager' })
      .returning();
    for (const key of ['users.manage_staff', 'users.suspend', 'users.roles.manage', 'users.view'])
      await db.execute(sql`insert into role_permissions values (${managerRole[0]!.id}, ${key})`);
    const manager = await newStaff([managerRole[0]!.slug]);
    const m = await staffSignIn(manager);
    const res = await m
      .patch(`/api/v1/admin/staff/${boss.a.id}/status`, { status: 'suspended', reason: 'take over' })
      .expect(422);
    expect(res.body.error.message).toMatch(/last active administrator/);
    await m.put(`/api/v1/admin/staff/${boss.a.id}/roles`, { roleIds: [] }).expect(403);
    await boss.b.get('/api/v1/admin/staff').expect(200);
  });

  it('suspends staff: their sessions end at once and the reason is audited', async () => {
    const { b } = await admin();
    const target = await newStaff(['moderator']);
    const t = await staffSignIn(target);
    await b
      .patch(`/api/v1/admin/staff/${target.id}/status`, { status: 'suspended', reason: 'left the team' })
      .expect(200);
    await t.get('/api/v1/admin/staff').expect(401);
    const [entry] = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.subjectId, target.id))
      .orderBy(sql`id desc`)
      .limit(1);
    expect(entry).toMatchObject({
      action: 'staff.suspended',
      actorType: 'staff',
      data: { reason: 'left the team' },
    });
    await b
      .patch(`/api/v1/admin/staff/${target.id}/status`, { status: 'active', reason: 'came back' })
      .expect(200);
  });

  it('revokes a staff member’s sessions on request', async () => {
    const { b } = await admin();
    const target = await newStaff(['moderator']);
    const t = await staffSignIn(target);
    await b.post(`/api/v1/admin/staff/${target.id}/sessions/revoke`).expect(200);
    await t.get('/api/v1/admin/staff').expect(401);
  });
});

describe('rider accounts from the staff portal (G18, P7)', () => {
  it('suspends a rider: sessions end, the rider can sign in to read but not write, reinstating needs users.activate', async () => {
    const { b: mod } = await moderator();
    const u = await rider();
    const r = browser(app);
    r.keep(await r.agent.post('/api/v1/auth/login').send({ email: u.email, password: PASSWORD }).expect(200));

    const bad = await mod.post(`/api/v1/admin/riders/${u.id}/suspend`, {}).expect(400);
    expect(bad.body.error.fields.reason).toBeDefined();
    await mod.post(`/api/v1/admin/riders/${u.id}/suspend`, { reason: 'posting spam' }).expect(200);
    await r.get('/api/v1/me/profile').expect(401);
    await mod.post(`/api/v1/admin/riders/${u.id}/suspend`, { reason: 'posting spam' }).expect(409);

    const back = browser(app);
    const login = back.keep(
      await back.agent.post('/api/v1/auth/login').send({ email: u.email, password: PASSWORD }).expect(200),
    );
    expect(login.body.data.rider.status).toBe('suspended');

    await mod.post(`/api/v1/admin/riders/${u.id}/reinstate`, { reason: 'appeal accepted' }).expect(403);
    const { b: boss } = await admin();
    await boss.post(`/api/v1/admin/riders/${u.id}/reinstate`, { reason: 'appeal accepted' }).expect(200);
    const actions = (await db.select().from(auditLogs).where(eq(auditLogs.subjectId, u.id))).map(
      (e) => e.action,
    );
    expect(actions).toEqual(expect.arrayContaining(['rider.suspended', 'rider.reinstated']));
  });

  it('answers 404 for an unknown rider and signs a rider out everywhere', async () => {
    const { b } = await admin();
    await b
      .post('/api/v1/admin/riders/00000000-0000-7000-8000-000000000000/suspend', { reason: 'nobody here' })
      .expect(404);
    const u = await rider();
    const r = browser(app);
    r.keep(await r.agent.post('/api/v1/auth/login').send({ email: u.email, password: PASSWORD }).expect(200));
    await b.post(`/api/v1/admin/riders/${u.id}/sessions/revoke`).expect(200);
    await r.get('/api/v1/me/profile').expect(401);
  });

  it('shows rider emails only to staff holding users.emails.view', async () => {
    const u = await rider();
    const { b: mod } = await moderator();
    const { b: boss } = await admin();
    const find = (res: { body: { data: { id: string; email?: string }[] } }) =>
      res.body.data.find((x) => x.id === u.id);
    expect(find(await mod.get('/api/v1/admin/riders?perPage=100').expect(200))).not.toHaveProperty('email');
    expect(find(await boss.get('/api/v1/admin/riders?perPage=100').expect(200))).toMatchObject({
      email: u.email,
    });
    await mod.get('/api/v1/admin/riders?perPage=101').expect(400);
  });
});

describe('audit log viewer', () => {
  it('needs audit.view and lists security events newest first', async () => {
    const { b: mod } = await moderator();
    await mod.get('/api/v1/admin/audit-logs').expect(403);
    const { b } = await admin();
    const res = await b.get('/api/v1/admin/audit-logs?action=staff.mfa_enrolled&perPage=5').expect(200);
    expect(res.body.meta).toMatchObject({ page: 1, perPage: 5 });
    expect(res.body.data.length).toBeGreaterThan(0);
    expect(res.body.data.every((e: { action: string }) => e.action === 'staff.mfa_enrolled')).toBe(true);
    expect(JSON.stringify(res.body)).not.toMatch(/ip_?hmac/i);
  });
});

// ---- S1.1 staff MFA first enrolment (acceptance A1–A18, A8b–A8f) ----

describe('staff MFA first enrolment (S1.1)', () => {
  const ENROL_PATH = 'http://localhost:5274/enrol';
  const start = (token: string) => request(app).post('/api/v1/admin/auth/enrolment/start').send({ token });
  const sessionsOf = (id: string) =>
    db.select().from(staffSessions).where(eq(staffSessions.staffAccountId, id));
  const openLinks = (id: string) =>
    db
      .select()
      .from(staffTokens)
      .where(
        and(
          eq(staffTokens.staffAccountId, id),
          eq(staffTokens.purpose, 'mfa_enrol'),
          isNull(staffTokens.usedAt),
        ),
      );
  const loginOutcomes = async (id: string) =>
    (await db.select().from(loginEvents).where(eq(loginEvents.accountId, id))).map((e) => e.outcome);
  const auditOf = async (id: string) => db.select().from(auditLogs).where(eq(auditLogs.subjectId, id));
  /** A browser holding an open enrolment session (after set-up), with the secret. */
  async function midEnrolment(account: { id: string; email: string }) {
    const b = browser(app);
    b.keep(
      await b.agent
        .post('/api/v1/admin/auth/enrolment/start')
        .send({ token: await enrolmentLink(account.email) })
        .expect(200),
    );
    const setup = await b.post('/api/v1/admin/auth/mfa/setup').expect(200);
    return { b, secret: setup.body.data.secret as string };
  }

  it('A1: refuses password-only sign-in before enrolment, with no session', async () => {
    const a = await newStaff(['admin']);
    const res = await request(app)
      .post('/api/v1/admin/auth/login')
      .send({ email: a.email, password: PASSWORD })
      .expect(403);
    expect(res.body.error.code).toBe('mfa_enrolment_required');
    expect(cookieOf(res, 'mrn_staff_session')).toBeUndefined();
    expect(await sessionsOf(a.id)).toHaveLength(0);
    expect(await loginOutcomes(a.id)).toEqual(['enrolment_required']);
    // A wrong password still gets the generic answer (nothing learned about enrolment state).
    const wrong = await request(app)
      .post('/api/v1/admin/auth/login')
      .send({ email: a.email, password: 'not the password at all' })
      .expect(401);
    expect(wrong.body.error.code).toBe('invalid_credentials');
  });

  it('A2/A3: accepts enrolment only in an enrolment session, which reaches nothing else', async () => {
    const guest = browser(app);
    await guest.post('/api/v1/admin/auth/mfa/setup').expect(401);
    await guest.post('/api/v1/admin/auth/mfa/enable', { code: '123456' }).expect(401);

    const enrolled = await newStaff(['moderator']);
    await staffSignIn(enrolled);
    const signIn = browser(app);
    signIn.keep(
      await signIn.agent
        .post('/api/v1/admin/auth/login')
        .send({ email: enrolled.email, password: PASSWORD })
        .expect(200),
    );
    for (const path of ['/api/v1/admin/auth/mfa/setup', '/api/v1/admin/auth/mfa/enable']) {
      const r = await signIn.post(path, { code: '123456' }).expect(403);
      expect(r.body.error.code).toBe('enrolment_session_required');
    }

    const a = await newStaff(['admin']);
    const { b } = await midEnrolment(a);
    for (const path of ['/api/v1/admin/staff', '/api/v1/admin/audit-logs', '/api/v1/admin/roles']) {
      const r = await b.get(path).expect(401);
      expect(r.body.error.code).toBe('mfa_required');
    }
    await b
      .post('/api/v1/admin/staff/invitations', { email: uniqueEmail('x'), name: 'X Person', roleIds: [] })
      .expect(401);
    await b.post('/api/v1/admin/auth/confirm-password', { password: PASSWORD }).expect(401);
    await b
      .put('/api/v1/admin/auth/password', { currentPassword: PASSWORD, newPassword: `${PASSWORD} 2` })
      .expect(401);
    await b.post('/api/v1/admin/auth/mfa/verify', { code: '123456' }).expect(409);
    const state = await b.get('/api/v1/admin/auth/session').expect(200);
    expect(state.body.data).toMatchObject({ mfa: 'enroll', staff: { id: a.id, permissions: [] } });
    await b.post('/api/v1/admin/auth/logout').expect(204);
    expect(await sessionsOf(a.id)).toHaveLength(0);
  });

  it('A4: invitation leads straight into enrolment, and enabling replaces the session', async () => {
    const { b: inviter } = await admin();
    const email = uniqueEmail('invitee');
    await inviter
      .post('/api/v1/admin/staff/invitations', {
        email,
        name: 'New Moderator',
        roleIds: [await roleId('moderator')],
      })
      .expect(201);
    const token = tokenFrom(mails, email, 'http://localhost:5274/accept-invitation');
    const b = browser(app);
    const accepted = b.keep(
      await b.agent
        .post('/api/v1/admin/auth/invitations/accept')
        .send({ token, name: 'New Moderator', password: PASSWORD })
        .expect(201),
    );
    expect(accepted.body.data).toMatchObject({ mfa: 'enroll', staff: { email, permissions: [] } });
    const oldCookie = cookieOf(accepted, 'mrn_staff_session')!.split(';')[0]!;
    const enrolCsrf = b.csrf;
    const [created] = await db.select().from(staffAccounts).where(eq(staffAccounts.email, email));
    const [enrolSession] = await sessionsOf(created!.id);
    expect(enrolSession!.purpose).toBe('enrol');

    await request(app)
      .post('/api/v1/admin/auth/invitations/accept')
      .send({ token, name: 'Again', password: PASSWORD })
      .expect(400);

    const setup = await b.post('/api/v1/admin/auth/mfa/setup').expect(200);
    const enabledAt = Date.now();
    b.keep(
      await b
        .post('/api/v1/admin/auth/mfa/enable', {
          code: await totpFor(db, created!.id, setup.body.data.secret),
        })
        .expect(200),
    );
    expect(b.csrf).not.toBe(enrolCsrf);
    const after = await sessionsOf(created!.id);
    expect(after).toHaveLength(1);
    expect(after[0]!.id).not.toBe(enrolSession!.id);
    expect(after[0]!.purpose).toBe('sign_in');
    expect(after[0]!.mfaVerifiedAt).not.toBeNull();
    expect(Math.abs(after[0]!.absoluteExpiresAt.getTime() - (enabledAt + 8 * 3_600_000))).toBeLessThan(5000);
    expect(after[0]!.idleExpiresAt.getTime() - enabledAt).toBeLessThanOrEqual(15 * 60_000 + 5000);

    await request(app).get('/api/v1/admin/staff').set('Cookie', oldCookie).expect(401);
    const stale = await request(app).get('/api/v1/admin/auth/session').set('Cookie', oldCookie).expect(200);
    expect(stale.body.data.staff).toBeNull();
    await b.get('/api/v1/admin/staff').expect(200);
  });

  it('A5: stores enrolment credentials as SHA-256 of 32 random bytes only', async () => {
    const a = await newStaff(['moderator']);
    const token = await enrolmentLink(a.email);
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    const rows = await db.select().from(staffTokens).where(eq(staffTokens.staffAccountId, a.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).toBe(sha256(token));
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it('A6: binds enrolment credentials to the account and purpose', async () => {
    const a = await newStaff(['moderator']);
    const other = await newStaff(['moderator']);
    const res = await start(await enrolmentLink(a.email)).expect(200);
    expect(res.body.data.staff.id).toBe(a.id);
    expect(await sessionsOf(other.id)).toHaveLength(0);

    // A password-reset token is refused at enrolment, and an enrolment token at password reset.
    const reset = await issueToken(db, 'staff', other.id, 'password_reset');
    expect((await start(reset).expect(400)).body.error.code).toBe('invalid_token');
    const enrol = await enrolmentLink(other.email);
    await request(app)
      .post('/api/v1/admin/auth/password/reset')
      .send({ token: enrol, password: `${PASSWORD} new` })
      .expect(400);

    // Never for an enrolled or inactive account.
    const enrolled = await newStaff(['moderator']);
    await staffSignIn(enrolled);
    await expect(enrolmentLink(enrolled.email)).rejects.toThrow(/already enrolled/);
    await start(await issueToken(db, 'staff', enrolled.id, 'mfa_enrol')).expect(400);
    const suspended = await newStaff(['moderator']);
    const link = await enrolmentLink(suspended.email);
    await db.update(staffAccounts).set({ status: 'suspended' }).where(eq(staffAccounts.id, suspended.id));
    await start(link).expect(400);
    expect(await sessionsOf(suspended.id)).toHaveLength(0);
  });

  it('A7: expires enrolment credentials after 15 minutes', async () => {
    const a = await newStaff(['moderator']);
    const issued = Date.now();
    const token = await enrolmentLink(a.email);
    const [row] = await db
      .select()
      .from(staffTokens)
      .where(eq(staffTokens.tokenHash, sha256(token)));
    expect(Math.abs(row!.expiresAt.getTime() - (issued + 15 * 60_000))).toBeLessThan(5000);
    await db
      .update(staffTokens)
      .set({ expiresAt: sql`now() - interval '1 second'` })
      .where(eq(staffTokens.id, row!.id));
    expect((await start(token).expect(400)).body.error.code).toBe('invalid_token');
  });

  it('A8: uses an enrolment credential once', async () => {
    const a = await newStaff(['moderator']);
    const token = await enrolmentLink(a.email);
    await start(token).expect(200);
    await start(token).expect(400);
  });

  it('A8b concurrency: simultaneous enrolment starts give exactly one session', async () => {
    const a = await newStaff(['moderator']);
    const token = await enrolmentLink(a.email);
    const results = await Promise.all(Array.from({ length: 5 }, () => start(token)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 400, 400, 400, 400]);
    const sessions = await sessionsOf(a.id);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.purpose).toBe('enrol');
    const [row] = await db
      .select()
      .from(staffTokens)
      .where(eq(staffTokens.tokenHash, sha256(token)));
    expect(row!.usedAt).not.toBeNull();
  });

  it('A8c concurrency: an MFA reset during enrolment ends it; only the new link works', async () => {
    const { b: adminB } = await admin();
    const a = await newStaff(['moderator']);
    const oldLink = await enrolmentLink(a.email);
    const b = browser(app);
    b.keep(await b.agent.post('/api/v1/admin/auth/enrolment/start').send({ token: oldLink }).expect(200));
    const setup = await b.post('/api/v1/admin/auth/mfa/setup').expect(200);

    await adminB.post(`/api/v1/admin/staff/${a.id}/mfa/reset`).expect(200);
    expect(await sessionsOf(a.id)).toHaveLength(0);
    await b.post('/api/v1/admin/auth/mfa/setup').expect(401);
    await b
      .post('/api/v1/admin/auth/mfa/enable', { code: await totpFor(db, a.id, setup.body.data.secret) })
      .expect(401);
    await start(oldLink).expect(400);
    const [acct] = await db.select().from(staffAccounts).where(eq(staffAccounts.id, a.id));
    expect(acct!.mfaSecretEnc).toBeNull();

    const fresh = tokenFrom(mails, a.email, ENROL_PATH);
    expect((await openLinks(a.id)).map((t) => t.tokenHash)).toEqual([sha256(fresh)]);
    await enrolWith(browser(app), a.id, fresh);
  });

  it('A8d concurrency: an enrolment start racing an MFA reset never leaves the old link usable', async () => {
    const { b: adminB } = await admin();
    const a = await newStaff(['moderator']);
    for (let i = 0; i < 5; i++) {
      const before = mails.length;
      const oldLink = await enrolmentLink(a.email);
      const [started, reset] = await Promise.all([
        start(oldLink),
        adminB.post(`/api/v1/admin/staff/${a.id}/mfa/reset`),
      ]);
      expect(reset.status).toBe(200);
      expect([200, 400]).toContain(started.status);
      expect(await sessionsOf(a.id)).toHaveLength(0);
      await start(oldLink).expect(400);
      const fresh = mails.slice(before).filter((m) => m.to === a.email);
      expect(fresh).toHaveLength(1);
      const freshToken = tokenFrom(fresh, a.email, ENROL_PATH);
      expect((await openLinks(a.id)).map((t) => t.tokenHash)).toEqual([sha256(freshToken)]);
    }
  });

  it('A8e concurrency: MFA enable racing a reset never leaves an authenticator or verified session', async () => {
    const { b: adminB } = await admin();
    const a = await newStaff(['moderator']);
    const outcomes = new Set<number>();
    for (let i = 0; i < 5; i++) {
      const before = mails.length;
      const { b, secret } = await midEnrolment(a);
      const code = await totpFor(db, a.id, secret);
      const [enabled, reset] = await Promise.all([
        b.post('/api/v1/admin/auth/mfa/enable', { code }),
        adminB.post(`/api/v1/admin/staff/${a.id}/mfa/reset`),
      ]);
      outcomes.add(enabled.status);
      expect(reset.status).toBe(200);
      expect([200, 401]).toContain(enabled.status);
      const [acct] = await db.select().from(staffAccounts).where(eq(staffAccounts.id, a.id));
      expect(acct!.mfaEnrolledAt).toBeNull();
      expect(acct!.mfaSecretEnc).toBeNull();
      expect(
        await db.select().from(staffRecoveryCodes).where(eq(staffRecoveryCodes.staffAccountId, a.id)),
      ).toHaveLength(0);
      expect((await sessionsOf(a.id)).filter((s) => s.mfaVerifiedAt)).toHaveLength(0);
      expect(await sessionsOf(a.id)).toHaveLength(0);
      // The enrolled secret's codes are useless: the password alone gets no session to try them in.
      await request(app)
        .post('/api/v1/admin/auth/login')
        .send({ email: a.email, password: PASSWORD })
        .expect(403);
      const freshToken = tokenFrom(mails.slice(before), a.email, ENROL_PATH);
      expect((await openLinks(a.id)).map((t) => t.tokenHash)).toEqual([sha256(freshToken)]);
    }
    expect(outcomes.size).toBeGreaterThan(0);
  });

  /**
   * Deterministic "reset wins" ordering: this transaction locks the account like a reset, waits until the
   * request is blocked on that lock (seen in pg_stat_activity), then resets and commits.
   */
  async function resetWhileBlocking<T>(staffId: string, send: () => Promise<T>) {
    let pending!: Promise<T>;
    let freshToken = '';
    await db.transaction(async (tx) => {
      await lockStaff(tx, staffId);
      pending = send();
      let blocked = false;
      for (let i = 0; i < 100 && !blocked; i++) {
        const r = await db.execute<{ n: number }>(
          sql`select count(*)::int as n from pg_stat_activity where wait_event_type = 'Lock' and query ilike '%staff_accounts%for update%'`,
        );
        blocked = r.rows[0]!.n > 0;
        if (!blocked) await new Promise((r) => setTimeout(r, 20));
      }
      expect(blocked).toBe(true);
      await clearStaffMfa(tx, staffId);
      freshToken = await issueEnrolmentToken(tx, staffId);
    });
    return { result: await pending, freshToken };
  }

  it('A8d concurrency (reset wins): an enrolment start blocked behind a reset fails', async () => {
    const a = await newStaff(['moderator']);
    const oldLink = await enrolmentLink(a.email);
    const { result, freshToken } = await resetWhileBlocking(a.id, () => start(oldLink).then((r) => r));
    expect(result.status).toBe(400);
    expect(await sessionsOf(a.id)).toHaveLength(0);
    expect((await openLinks(a.id)).map((t) => t.tokenHash)).toEqual([sha256(freshToken)]);
    await enrolWith(browser(app), a.id, freshToken);
  });

  it('A8e concurrency (reset wins): MFA enable blocked behind a reset fails and enrols nothing', async () => {
    const a = await newStaff(['moderator']);
    const { b, secret } = await midEnrolment(a);
    const code = await totpFor(db, a.id, secret);
    const { result } = await resetWhileBlocking(a.id, () =>
      b.post('/api/v1/admin/auth/mfa/enable', { code }).then((r) => r),
    );
    expect(result.status).toBe(401);
    const [acct] = await db.select().from(staffAccounts).where(eq(staffAccounts.id, a.id));
    expect(acct!.mfaEnrolledAt).toBeNull();
    expect(acct!.mfaSecretEnc).toBeNull();
    expect(await sessionsOf(a.id)).toHaveLength(0);
    expect(
      await db.select().from(staffRecoveryCodes).where(eq(staffRecoveryCodes.staffAccountId, a.id)),
    ).toHaveLength(0);
  });

  it('A9: a new enrolment link voids the old one and ends its enrolment session', async () => {
    const a = await newStaff(['moderator']);
    const first = await enrolmentLink(a.email);
    const unused = await enrolmentLink(a.email);
    await start(first).expect(400);
    const { b } = await (async () => {
      const br = browser(app);
      br.keep(await br.agent.post('/api/v1/admin/auth/enrolment/start').send({ token: unused }).expect(200));
      return { b: br };
    })();
    const third = await enrolmentLink(a.email);
    expect(await sessionsOf(a.id)).toHaveLength(0);
    await b.post('/api/v1/admin/auth/mfa/setup').expect(401);
    expect((await openLinks(a.id)).map((t) => t.tokenHash)).toEqual([sha256(third)]);
  });

  it('A10: keeps enrolment sessions short and unverifiable', async () => {
    const a = await newStaff(['moderator']);
    const { b } = await midEnrolment(a);
    const [s] = await sessionsOf(a.id);
    expect(s!.absoluteExpiresAt.getTime() - s!.createdAt.getTime()).toBeLessThanOrEqual(15 * 60_000 + 1000);
    expect(s!.mfaVerifiedAt).toBeNull();
    // Does not slide: an idle expiry close to now stays where it is after a request.
    await db
      .update(staffSessions)
      .set({ idleExpiresAt: sql`now() + interval '2 minutes'` })
      .where(eq(staffSessions.id, s!.id));
    const [before] = await sessionsOf(a.id);
    await b.get('/api/v1/admin/auth/session').expect(200);
    const [after] = await sessionsOf(a.id);
    expect(after!.idleExpiresAt.getTime()).toBe(before!.idleExpiresAt.getTime());
    // The database refuses an enrolment session that carries the second factor.
    await expect(
      db
        .update(staffSessions)
        .set({ mfaVerifiedAt: sql`now()` })
        .where(eq(staffSessions.id, s!.id)),
    ).rejects.toThrow();
    await expect(
      db.execute(sql`update staff_sessions set purpose = 'other' where id = ${s!.id}`),
    ).rejects.toThrow();
  });

  it('A11: administrator MFA reset emails a set-up link; the old authenticator stops working', async () => {
    const { b: adminB } = await admin();
    const a = await newStaff(['moderator']);
    const t = await staffSignIn(a);
    const oldSecret = secrets.get(a.id)!;
    const before = mails.length;
    await adminB.post(`/api/v1/admin/staff/${a.id}/mfa/reset`).expect(200);
    await t.get('/api/v1/admin/staff').expect(401);
    expect(await sessionsOf(a.id)).toHaveLength(0);
    const mail = mails.slice(before).find((m) => m.to === a.email)!;
    expect(mail.subject).toMatch(/two-step verification/i);
    const link = tokenFrom(mails, a.email, ENROL_PATH);
    await enrolWith(browser(app), a.id, link);
    const b = browser(app);
    b.keep(
      await b.agent.post('/api/v1/admin/auth/login').send({ email: a.email, password: PASSWORD }).expect(200),
    );
    await db.update(staffAccounts).set({ mfaLastStep: null }).where(eq(staffAccounts.id, a.id));
    await b.post('/api/v1/admin/auth/mfa/verify', { code: totpAt(oldSecret, currentStep()) }).expect(401);

    // A suspended person gets the reset but no link.
    const s = await newStaff(['moderator']);
    await db.update(staffAccounts).set({ status: 'suspended' }).where(eq(staffAccounts.id, s.id));
    const n = mails.length;
    await adminB.post(`/api/v1/admin/staff/${s.id}/mfa/reset`).expect(200);
    expect(mails.slice(n).filter((m) => m.to === s.email)).toHaveLength(0);
    expect(await openLinks(s.id)).toHaveLength(0);
  });

  it('A12: the console link enrols the first administrator end to end', async () => {
    const first = await newStaff(['admin']);
    const b = browser(app);
    await enrolWith(b, first.id, await enrolmentLink(first.email));
    await b.post('/api/v1/admin/auth/logout').expect(204);
    const again = browser(app);
    again.keep(
      await again.agent
        .post('/api/v1/admin/auth/login')
        .send({ email: first.email, password: PASSWORD })
        .expect(200),
    );
    again.keep(
      await again
        .post('/api/v1/admin/auth/mfa/verify', { code: await totpFor(db, first.id, secrets.get(first.id)!) })
        .expect(200),
    );
    await again.get('/api/v1/admin/staff').expect(200);
    // Console reset: clears the authenticator, ends sessions, returns a working link.
    const link = await resetStaffMfa(db, first.email, env.IP_HMAC_SECRET);
    await again.get('/api/v1/admin/staff').expect(401);
    await enrolWith(browser(app), first.id, link!);
  });

  it('A13/A14: audits each step and keeps every secret out of audit rows and logs', async () => {
    const logs: string[] = [];
    const logged = buildTestApp({
      logger: pino({ level: 'trace' }, { write: (l: string) => void logs.push(l) }),
    });
    const { b: inviter } = await admin();
    const email = uniqueEmail('audited');
    await inviter
      .post('/api/v1/admin/staff/invitations', { email, name: 'Audited Person', roleIds: [] })
      .expect(201);
    const invitation = tokenFrom(mails, email, 'http://localhost:5274/accept-invitation');
    const b = browser(logged.app);
    b.keep(
      await b.agent
        .post('/api/v1/admin/auth/invitations/accept')
        .send({ token: invitation, name: 'Audited Person', password: PASSWORD })
        .expect(201),
    );
    const setup = await b.post('/api/v1/admin/auth/mfa/setup').expect(200);
    const [acct] = await db.select().from(staffAccounts).where(eq(staffAccounts.email, email));
    await b.post('/api/v1/admin/auth/mfa/enable', { code: '000000' }).expect(401);
    const code = await totpFor(db, acct!.id, setup.body.data.secret);
    const enabled = b.keep(await b.post('/api/v1/admin/auth/mfa/enable', { code }).expect(200));
    await request(logged.app)
      .post('/api/v1/admin/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    await inviter.post(`/api/v1/admin/staff/${acct!.id}/mfa/reset`).expect(200);
    const link = tokenFrom(mails, email, ENROL_PATH);
    await request(logged.app)
      .post('/api/v1/admin/auth/login')
      .send({ email, password: PASSWORD })
      .expect(403);
    await request(logged.app).post('/api/v1/admin/auth/enrolment/start').send({ token: link }).expect(200);
    const consoleLink = await enrolmentLink(email);

    const rows = await auditOf(acct!.id);
    const actions = rows.map((r) => r.action);
    for (const action of [
      'staff.invitation_accepted',
      'staff.mfa_enrolled',
      'staff.mfa_reset',
      'staff.mfa_enrolment_link_issued',
      'staff.mfa_enrolment_started',
    ])
      expect(actions).toContain(action);
    const channels = rows
      .filter((r) => r.action === 'staff.mfa_enrolment_link_issued')
      .map((r) => (r.data as { channel: string }).channel);
    expect(channels.sort()).toEqual(['console', 'email']);
    expect(await loginOutcomes(acct!.id)).toEqual(
      expect.arrayContaining(['mfa_failed', 'mfa_success', 'success', 'enrolment_required']),
    );

    const secretsSeen = [
      invitation,
      link,
      consoleLink,
      setup.body.data.secret,
      setup.body.data.otpauthUri,
      code,
      PASSWORD,
      ...enabled.body.data.recoveryCodes,
    ];
    const auditText = JSON.stringify(rows);
    const logText = logs.join('\n');
    expect(logs.length).toBeGreaterThan(5);
    for (const secret of secretsSeen) {
      expect(auditText).not.toContain(secret);
      expect(logText).not.toContain(secret);
    }
    await logged.database.pool.end();
  });

  it('A15: rate-limits enrolment starts', async () => {
    const limited = buildTestApp({
      authLimits: { login: 1000, register: 1000, recovery: 1000, secondFactor: 1000, tokenLink: 2 },
    });
    const statuses: number[] = [];
    for (let i = 0; i < 3; i++)
      statuses.push(
        (
          await request(limited.app)
            .post('/api/v1/admin/auth/enrolment/start')
            .send({ token: `not-a-real-token-${i}` })
        ).status,
      );
    expect(statuses).toEqual([400, 400, 429]);
    await limited.database.pool.end();
  });

  it('A16: shows recovery codes once and stores only their hashes', async () => {
    const a = await newStaff(['moderator']);
    const b = browser(app);
    const enabled = await enrolWith(b, a.id, await enrolmentLink(a.email));
    const codes: string[] = enabled.body.data.recoveryCodes;
    expect(new Set(codes).size).toBe(10);
    const rows = await db
      .select()
      .from(staffRecoveryCodes)
      .where(eq(staffRecoveryCodes.staffAccountId, a.id));
    expect(rows.map((r) => r.codeHash).sort()).toEqual(
      codes.map((c) => sha256(normaliseRecoveryCode(c))).sort(),
    );
    const stored = JSON.stringify(rows);
    for (const c of codes) expect(stored).not.toContain(c);
    const state = await b.get('/api/v1/admin/auth/session').expect(200);
    for (const c of codes) expect(JSON.stringify(state.body)).not.toContain(c);
    await b.post('/api/v1/admin/auth/mfa/enable', { code: '123456' }).expect(403);
  });

  it('A17: migration 0006 added the enrolment constraints', async () => {
    const res = await db.execute<{ conname: string; def: string }>(
      sql`select conname, pg_get_constraintdef(oid) as def from pg_constraint where conname in ('staff_tokens_purpose', 'staff_sessions_purpose', 'staff_sessions_enrol_unverified', 'login_events_outcome') order by conname`,
    );
    const defs = Object.fromEntries(res.rows.map((r) => [r.conname, r.def]));
    expect(Object.keys(defs)).toHaveLength(4);
    expect(defs.staff_tokens_purpose).toContain('mfa_enrol');
    expect(defs.login_events_outcome).toContain('enrolment_required');
    expect(defs.staff_sessions_enrol_unverified).toContain('mfa_verified_at IS NULL');
  });
});

// ---- One-time-link rate limit (owner, 2026-11-29): 30 per 10 minutes per IP and endpoint ----

describe('one-time-link rate limit (staff set-up links and invitations)', () => {
  /** An open invitation for a new email, sent by `inviterId`; returns its plaintext token. */
  async function invitation(inviterId: string) {
    const token = randomToken();
    await db.insert(staffInvitations).values({
      email: uniqueEmail('office'),
      name: 'Office Person',
      tokenHash: sha256(token),
      invitedByStaffId: inviterId,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    return token;
  }

  it('lets more than five people behind one IP enrol and accept invitations (default limits)', async () => {
    const office = buildTestApp({ authLimits: DEFAULT_AUTH_LIMITS });
    try {
      const people = await Promise.all(Array.from({ length: 8 }, () => newStaff(['moderator'])));
      for (const p of people)
        await request(office.app)
          .post('/api/v1/admin/auth/enrolment/start')
          .send({ token: await enrolmentLink(p.email) })
          .expect(200);
      const inviter = await newStaff(['admin']);
      for (let i = 0; i < 8; i++)
        await request(office.app)
          .post('/api/v1/admin/auth/invitations/accept')
          .send({ token: await invitation(inviter.id), name: `Office Person ${i}`, password: PASSWORD })
          .expect(201);
    } finally {
      await office.database.pool.end();
    }
  });

  it('refuses the 31st attempt in 10 minutes per IP, with separate counters per endpoint', async () => {
    const office = buildTestApp({ authLimits: DEFAULT_AUTH_LIMITS });
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 31; i++)
        statuses.push(
          (
            await request(office.app)
              .post('/api/v1/admin/auth/enrolment/start')
              .send({ token: `not-a-real-token-${i}` })
          ).status,
        );
      expect(statuses.slice(0, 30).every((s) => s === 400)).toBe(true);
      expect(statuses[30]).toBe(429);
      const limited = await request(office.app)
        .post('/api/v1/admin/auth/enrolment/start')
        .send({ token: 'not-a-real-token-x' })
        .expect(429);
      expect(limited.body.error.code).toBe('rate_limited');
      expect(limited.headers['ratelimit-policy']).toMatch(/q=30; w=600/);
      // Even a valid link waits for the window: the limit applies before the token is looked at.
      const p = await newStaff(['moderator']);
      const link = await enrolmentLink(p.email);
      await request(office.app).post('/api/v1/admin/auth/enrolment/start').send({ token: link }).expect(429);
      expect(
        await db.select().from(staffSessions).where(eq(staffSessions.staffAccountId, p.id)),
      ).toHaveLength(0);
      // Invitation acceptance has its own counter, untouched by the set-up link attempts.
      await request(office.app)
        .post('/api/v1/admin/auth/invitations/accept')
        .send({ token: 'not-a-real-token-y', name: 'Nobody Here', password: PASSWORD })
        .expect(400);
    } finally {
      await office.database.pool.end();
    }
  });

  it('keeps the other staff limits unchanged: sign-in 5 per minute, recovery 5 per 10 minutes', async () => {
    const office = buildTestApp({ authLimits: DEFAULT_AUTH_LIMITS });
    try {
      const email = uniqueEmail('guess');
      for (let i = 0; i < 5; i++)
        await request(office.app)
          .post('/api/v1/admin/auth/login')
          .send({ email, password: `wrong guess ${i}` })
          .expect(401);
      await request(office.app)
        .post('/api/v1/admin/auth/login')
        .send({ email, password: 'wrong guess 6' })
        .expect(429);
      for (let i = 0; i < 5; i++)
        await request(office.app).post('/api/v1/admin/auth/password/forgot').send({ email }).expect(202);
      await request(office.app).post('/api/v1/admin/auth/password/forgot').send({ email }).expect(429);
      expect(DEFAULT_AUTH_LIMITS).toEqual({
        login: 5,
        register: 5,
        recovery: 5,
        secondFactor: 5,
        tokenLink: 30,
      });
    } finally {
      await office.database.pool.end();
    }
  });

  it('never consumes a valid link that is refused with 429; it still works once from an available bucket', async () => {
    const limited = buildTestApp({ authLimits: { ...DEFAULT_AUTH_LIMITS, tokenLink: 1 } });
    try {
      // Set-up link.
      const p = await newStaff(['moderator']);
      const link = await enrolmentLink(p.email);
      const start = (token: string, ip = '198.51.100.20') =>
        request(limited.app)
          .post('/api/v1/admin/auth/enrolment/start')
          .set('X-Forwarded-For', ip)
          .send({ token });
      await start('not-a-real-token-1').expect(400); // uses the one allowed attempt
      await start(link).expect(429);
      const [row] = await db
        .select()
        .from(staffTokens)
        .where(eq(staffTokens.tokenHash, sha256(link)));
      expect(row!.usedAt).toBeNull();
      expect(
        await db.select().from(staffSessions).where(eq(staffSessions.staffAccountId, p.id)),
      ).toHaveLength(0);
      expect(
        (await db.select().from(auditLogs).where(eq(auditLogs.subjectId, p.id))).map((a) => a.action),
      ).not.toContain('staff.mfa_enrolment_started');

      // Invitation.
      const inviter = await newStaff(['admin']);
      const token = await invitation(inviter.id);
      const accept = (t: string, ip = '198.51.100.20') =>
        request(limited.app)
          .post('/api/v1/admin/auth/invitations/accept')
          .set('X-Forwarded-For', ip)
          .send({ token: t, name: 'Patient Person', password: PASSWORD });
      await accept('not-a-real-token-2').expect(400);
      await accept(token).expect(429);
      const [inv] = await db
        .select()
        .from(staffInvitations)
        .where(eq(staffInvitations.tokenHash, sha256(token)));
      expect(inv!.acceptedAt).toBeNull();
      expect(await db.select().from(staffAccounts).where(eq(staffAccounts.email, inv!.email))).toHaveLength(
        0,
      );

      // An available IP bucket proves the refused links were not consumed.
      await start(link, '198.51.100.21').expect(200);
      const [used] = await db
        .select()
        .from(staffTokens)
        .where(eq(staffTokens.tokenHash, sha256(link)));
      expect(used!.usedAt).not.toBeNull();
      await accept(token, '198.51.100.21').expect(201);
      await start(link, '198.51.100.22').expect(400);
      await accept(token, '198.51.100.22').expect(400);
    } finally {
      await limited.database.pool.end();
    }
  });

  it('refuses a breached password at invitation acceptance without using up the invitation', async () => {
    const BREACHED = 'breached staff password 1';
    const checked = buildTestApp({ breachCheck: async (p) => p === BREACHED });
    try {
      const inviter = await newStaff(['admin']);
      const token = await invitation(inviter.id);
      const res = await request(checked.app)
        .post('/api/v1/admin/auth/invitations/accept')
        .send({ token, name: 'Careful Person', password: BREACHED })
        .expect(400);
      expect(res.body.error.fields.password[0]).toMatch(/known data breach/);
      await request(checked.app)
        .post('/api/v1/admin/auth/invitations/accept')
        .send({ token, name: 'Careful Person', password: PASSWORD })
        .expect(201);
    } finally {
      await checked.database.pool.end();
    }
  });
});

// ---- S1.2b: session expiry in the session state (E1) and the staff reset limit (E3) ----

describe('session expiry times (S1.2b, E1)', () => {
  const expiresAt = (res: { body: { data: { expiresAt: { idle: string; absolute: string } | null } } }) =>
    res.body.data.expiresAt;
  const rowOf = async (staffId: string) =>
    (await db.select().from(staffSessions).where(eq(staffSessions.staffAccountId, staffId)))[0]!;

  it('is null without a session', async () => {
    const res = await request(app).get('/api/v1/admin/auth/session').expect(200);
    expect(expiresAt(res)).toBeNull();
  });

  it('reports the server times of a password-pending and an enrolment session (neither slides)', async () => {
    const a = await newStaff(['moderator']);
    await staffSignIn(a);
    await db.delete(staffSessions).where(eq(staffSessions.staffAccountId, a.id));
    const b = browser(app);
    const login = b.keep(
      await b.agent.post('/api/v1/admin/auth/login').send({ email: a.email, password: PASSWORD }).expect(200),
    );
    const pending = await rowOf(a.id);
    expect(expiresAt(login)).toEqual({
      idle: pending.idleExpiresAt.toISOString(),
      absolute: pending.absoluteExpiresAt.toISOString(),
    });
    expect(pending.absoluteExpiresAt.getTime() - pending.createdAt.getTime()).toBeLessThanOrEqual(
      10 * 60_000 + 1000,
    );
    await db
      .update(staffSessions)
      .set({ idleExpiresAt: sql`now() + interval '2 minutes'` })
      .where(eq(staffSessions.id, pending.id));
    const later = await b.get('/api/v1/admin/auth/session').expect(200);
    expect(expiresAt(later)!.idle).toBe((await rowOf(a.id)).idleExpiresAt.toISOString()); // not slid

    const e = await newStaff(['moderator']);
    const start = await request(app)
      .post('/api/v1/admin/auth/enrolment/start')
      .send({ token: await enrolmentLink(e.email) })
      .expect(200);
    const enrol = await rowOf(e.id);
    expect(expiresAt(start)).toEqual({
      idle: enrol.idleExpiresAt.toISOString(),
      absolute: enrol.absoluteExpiresAt.toISOString(),
    });
    expect(enrol.absoluteExpiresAt.getTime() - enrol.createdAt.getTime()).toBeLessThanOrEqual(
      15 * 60_000 + 1000,
    );
  });

  it('slides the idle time of a full session on use, and never moves the absolute time', async () => {
    const a = await newStaff(['moderator']);
    const b = await staffSignIn(a);
    const first = expiresAt(await b.get('/api/v1/admin/auth/session').expect(200))!;
    const row = await rowOf(a.id);
    expect(first).toEqual({
      idle: row.idleExpiresAt.toISOString(),
      absolute: row.absoluteExpiresAt.toISOString(),
    });
    expect(Math.round((row.absoluteExpiresAt.getTime() - row.createdAt.getTime()) / 3_600_000)).toBe(8);

    // Close to the idle end: the next request slides it to 15 minutes from now; absolute unchanged.
    await db
      .update(staffSessions)
      .set({ idleExpiresAt: sql`now() + interval '1 minute'` })
      .where(eq(staffSessions.id, row.id));
    const before = Date.now();
    const slid = expiresAt(await b.get('/api/v1/admin/auth/session').expect(200))!;
    expect(Date.parse(slid.idle) - before).toBeGreaterThan(14 * 60_000);
    expect(Date.parse(slid.idle) - before).toBeLessThanOrEqual(15 * 60_000 + 5000);
    expect(slid.idle).toBe((await rowOf(a.id)).idleExpiresAt.toISOString());
    expect(slid.absolute).toBe(first.absolute);

    // Near the absolute end the idle time is capped by it.
    await db
      .update(staffSessions)
      .set({
        idleExpiresAt: sql`now() + interval '1 minute'`,
        absoluteExpiresAt: sql`now() + interval '5 minutes'`,
      })
      .where(eq(staffSessions.id, row.id));
    const capped = expiresAt(await b.get('/api/v1/admin/auth/session').expect(200))!;
    expect(capped.idle).toBe(capped.absolute);

    // A password change starts a new session id but keeps the same absolute end.
    const fixedAbsolute = (await rowOf(a.id)).absoluteExpiresAt.toISOString();
    b.keep(
      await b
        .put('/api/v1/admin/auth/password', { currentPassword: PASSWORD, newPassword: `${PASSWORD} changed` })
        .expect(200),
    );
    expect(expiresAt(await b.get('/api/v1/admin/auth/session').expect(200))!.absolute).toBe(fixedAbsolute);
  });

  it('gives sign-in step two the times of its new full session', async () => {
    const a = await newStaff(['moderator']);
    await staffSignIn(a);
    await db.delete(staffSessions).where(eq(staffSessions.staffAccountId, a.id));
    const b = browser(app);
    b.keep(
      await b.agent.post('/api/v1/admin/auth/login').send({ email: a.email, password: PASSWORD }).expect(200),
    );
    const verified = b.keep(
      await b
        .post('/api/v1/admin/auth/mfa/verify', { code: await totpFor(db, a.id, secrets.get(a.id)!) })
        .expect(200),
    );
    const full = (await db.select().from(staffSessions).where(eq(staffSessions.staffAccountId, a.id))).find(
      (s) => s.mfaVerifiedAt,
    )!;
    expect(expiresAt(verified)).toEqual({
      idle: full.idleExpiresAt.toISOString(),
      absolute: full.absoluteExpiresAt.toISOString(),
    });
    expect(Math.round((full.absoluteExpiresAt.getTime() - full.createdAt.getTime()) / 3_600_000)).toBe(8);
  });
});

describe('staff password reset limit (S1.2b, E3)', () => {
  it('allows more than five resets from one IP and refuses the 31st, with its own counter', async () => {
    const office = buildTestApp({ authLimits: DEFAULT_AUTH_LIMITS });
    try {
      for (let i = 0; i < 7; i++) {
        const p = await newStaff(['moderator']);
        const token = await issueToken(db, 'staff', p.id, 'password_reset');
        await request(office.app)
          .post('/api/v1/admin/auth/password/reset')
          .send({ token, password: `${PASSWORD} reset ${i}` })
          .expect(200);
      }
      const statuses: number[] = [];
      for (let i = 0; i < 24; i++)
        statuses.push(
          (
            await request(office.app)
              .post('/api/v1/admin/auth/password/reset')
              .send({ token: `not-a-real-token-${i}`, password: `${PASSWORD} x` })
          ).status,
        );
      expect(statuses.slice(0, 23).every((s) => s === 400)).toBe(true);
      const limited = await request(office.app)
        .post('/api/v1/admin/auth/password/reset')
        .send({ token: 'not-a-real-token-z', password: `${PASSWORD} x` })
        .expect(429);
      expect(limited.headers['ratelimit-policy']).toMatch(/q=30; w=600/);
      expect(statuses[23]).toBe(429);
      // Forgot keeps its own limit (email + IP) and the set-up link its own counter.
      await request(office.app)
        .post('/api/v1/admin/auth/password/forgot')
        .send({ email: uniqueEmail('f') })
        .expect(202);
      await request(office.app)
        .post('/api/v1/admin/auth/enrolment/start')
        .send({ token: 'not-a-real-token-e' })
        .expect(400);
    } finally {
      await office.database.pool.end();
    }
  });

  it('never consumes a valid reset token refused with 429; it still works once from an available bucket', async () => {
    const limited = buildTestApp({ authLimits: { ...DEFAULT_AUTH_LIMITS, tokenLink: 1 } });
    try {
      const p = await newStaff(['moderator']);
      const token = await issueToken(db, 'staff', p.id, 'password_reset');
      const reset = (t: string, ip = '198.51.100.20') =>
        request(limited.app)
          .post('/api/v1/admin/auth/password/reset')
          .set('X-Forwarded-For', ip)
          .send({ token: t, password: `${PASSWORD} new` });
      await reset('not-a-real-token-1').expect(400);
      await reset(token).expect(429);
      const [row] = await db
        .select()
        .from(staffTokens)
        .where(eq(staffTokens.tokenHash, sha256(token)));
      expect(row!.usedAt).toBeNull();
      await reset(token, '198.51.100.21').expect(200);
      await reset(token, '198.51.100.22').expect(400);
    } finally {
      await limited.database.pool.end();
    }
  });
});

describe('roles and the permission catalogue (P2, S1.3a)', () => {
  const roleName = () =>
    `Role ${randomToken()
      .slice(0, 8)
      .replace(/[^A-Za-z0-9]/g, 'x')}`;
  /** A custom role made directly in the database (test data), and a signed-in staff member holding it. */
  async function holderOf(keys: string[]) {
    const slug = `t_${randomToken()
      .slice(0, 10)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, 'x')}`;
    const [r] = await db.insert(roles).values({ slug, name: roleName() }).returning();
    for (const key of keys) await db.execute(sql`insert into role_permissions values (${r!.id}, ${key})`);
    const a = await newStaff([r!.slug]);
    return { role: r!, a, b: await staffSignIn(a) };
  }
  const auditFor = (subjectId: string) =>
    db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.subjectId, subjectId))
      .orderBy(sql`id`);
  const auditCount = async () => (await db.select({ n: sql<number>`count(*)::int` }).from(auditLogs))[0]!.n;
  const activeAdmins = async () =>
    (
      await db.execute<{ n: number }>(sql`
        select count(*)::int as n from staff_accounts sa join staff_account_roles sar on sar.staff_account_id = sa.id
        join roles r on r.id = sar.role_id where r.slug = 'admin' and sa.status = 'active'`)
    ).rows[0]!.n;
  const unconfirm = (staffId: string) =>
    db.update(staffSessions).set({ confirmedAt: null }).where(eq(staffSessions.staffAccountId, staffId));
  const permissionRows = async (roleIdValue: string) =>
    (await db.execute(sql`select 1 from role_permissions where role_id = ${roleIdValue}`)).rows.length;

  it('lists every registry key exactly once, grouped by module, to roles.manage holders only', async () => {
    await request(app).get('/api/v1/admin/permissions').expect(401);
    await request(app).get('/api/v1/admin/roles').expect(401);
    // Moderators hold users.view but not roles.manage (owner decision S1.3a: both reads need roles.manage).
    const { b: mod } = await moderator();
    for (const path of ['/api/v1/admin/permissions', '/api/v1/admin/roles']) {
      const r = await mod.get(path).expect(403);
      expect(r.body.error.code).toBe('forbidden');
    }
    const { b } = await holderOf(['roles.manage']);
    const res = await b.get('/api/v1/admin/permissions').expect(200);
    expect(res.body.data.map((g: { module: string }) => g.module)).toEqual([...PERMISSION_MODULES]);
    const keys = res.body.data.flatMap((g: { permissions: string[] }) => g.permissions);
    expect(keys).toHaveLength(PERMISSIONS.length);
    expect(new Set(keys)).toEqual(new Set(PERMISSIONS));
    const group = (m: string) =>
      res.body.data.find((g: { module: string }) => g.module === m).permissions as string[];
    expect(group('contributions')).toContain('moderation.evidence.view');
    expect(group('settings')).toContain('system.cache.manage');
    const list = await b.get('/api/v1/admin/roles').expect(200);
    const adminRole = list.body.data.find((r: { slug: string }) => r.slug === 'admin');
    expect(adminRole).toMatchObject({ isSystem: true, permissions: [...PERMISSIONS] });
    expect(typeof adminRole.staffCount).toBe('number');
  });

  it('creates a role with a slug from its name, audits it, and refuses a name in use', async () => {
    const { b } = await admin();
    const name = `Content Team ${randomToken()
      .slice(0, 6)
      .replace(/[^A-Za-z0-9]/g, 'x')}`;
    const res = await b
      .post('/api/v1/admin/roles', { name, permissions: ['places.review', 'audit.view', 'audit.view'] })
      .expect(201);
    const created = res.body.data;
    expect(created).toMatchObject({
      name,
      slug: name.toLowerCase().replace(/ /g, '_'),
      isSystem: false,
      permissions: ['audit.view', 'places.review'],
      staffCount: 0,
    });
    const [entry] = await auditFor(created.id);
    expect(entry).toMatchObject({
      action: 'role.created',
      actorType: 'staff',
      subjectType: 'role',
      data: { slug: created.slug, name, permissions: ['audit.view', 'places.review'] },
    });
    // The same name in another case, or a name leading to the same slug.
    for (const clash of [name.toUpperCase(), name.replace(/ /g, '-')]) {
      const r = await b.post('/api/v1/admin/roles', { name: clash, permissions: [] }).expect(409);
      expect(r.body.error.fields.name).toEqual(['A role with this name already exists.']);
    }
    for (const bad of [
      { name: 'x', permissions: [] },
      { name: 'Valid name', permissions: ['not.a.permission'] },
      { name: 'Valid name' },
    ])
      await b.post('/api/v1/admin/roles', bad).expect(400);
    expect((await auditFor(created.id)).map((e) => e.action)).toEqual(['role.created']);
  });

  it('needs a recent password for every change; the action works once the password is confirmed', async () => {
    const { a, b } = await admin();
    const victim = (await b.post('/api/v1/admin/roles', { name: roleName(), permissions: [] }).expect(201))
      .body.data;
    await unconfirm(a.id);
    const name = roleName();
    const refused = [
      await b.post('/api/v1/admin/roles', { name, permissions: [] }),
      await b.patch(`/api/v1/admin/roles/${victim.id}`, { name: roleName() }),
      await b.delete(`/api/v1/admin/roles/${victim.id}`),
    ];
    for (const r of refused) {
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe('password_confirmation_required');
    }
    expect(await db.select().from(roles).where(eq(roles.name, name))).toHaveLength(0);
    expect((await auditFor(victim.id)).map((e) => e.action)).toEqual(['role.created']);
    // A wrong password confirms nothing.
    await b.post('/api/v1/admin/auth/confirm-password', { password: `${PASSWORD} wrong` }).expect(401);
    await b.delete(`/api/v1/admin/roles/${victim.id}`).expect(403);
    await b.post('/api/v1/admin/auth/confirm-password', { password: PASSWORD }).expect(200);
    await b.delete(`/api/v1/admin/roles/${victim.id}`).expect(200);
    // Reads never ask for the password.
    await unconfirm(a.id);
    await b.get('/api/v1/admin/roles').expect(200);
    await b.get('/api/v1/admin/permissions').expect(200);
  });

  it('never lets a non-administrator build, change or delete a role around a permission they lack', async () => {
    const boss = await admin();
    const other = (
      await boss.b
        .post('/api/v1/admin/roles', { name: roleName(), permissions: ['users.view', 'audit.view'] })
        .expect(201)
    ).body.data;
    const { a, b } = await holderOf(['roles.manage', 'users.view', 'users.suspend']);
    const before = await auditCount();
    // Create: only permissions they hold.
    const add = await b
      .post('/api/v1/admin/roles', { name: roleName(), permissions: ['users.view', 'audit.view'] })
      .expect(403);
    expect(add.body.error.code).toBe('forbidden');
    await b
      .post('/api/v1/admin/roles', { name: roleName(), permissions: ['settings.security.manage'] })
      .expect(403);
    const own = (
      await b.post('/api/v1/admin/roles', { name: roleName(), permissions: ['users.suspend'] }).expect(201)
    ).body.data;
    // Edit: no adding what they lack, even to a role they created.
    await b
      .patch(`/api/v1/admin/roles/${own.id}`, { permissions: ['users.suspend', 'audit.view'] })
      .expect(403);
    // A role holding a permission they lack: no rename, no removal, no deletion.
    await b.patch(`/api/v1/admin/roles/${other.id}`, { name: roleName() }).expect(403);
    await b.patch(`/api/v1/admin/roles/${other.id}`, { permissions: ['users.view'] }).expect(403);
    await b.delete(`/api/v1/admin/roles/${other.id}`).expect(403);
    await b.patch(`/api/v1/admin/roles/${await roleId('moderator')}`, { permissions: [] }).expect(403);
    // Nor can they give themselves more through the role they hold.
    const [held] = await db
      .select()
      .from(staffAccountRoles)
      .where(eq(staffAccountRoles.staffAccountId, a.id));
    await b
      .patch(`/api/v1/admin/roles/${held!.roleId}`, {
        permissions: ['roles.manage', 'users.view', 'users.suspend', 'audit.view'],
      })
      .expect(403);
    await b.get('/api/v1/admin/audit-logs').expect(403);
    // Within what they hold, changes work.
    await b
      .patch(`/api/v1/admin/roles/${own.id}`, { permissions: ['users.suspend', 'users.view'] })
      .expect(200);
    await b.delete(`/api/v1/admin/roles/${own.id}`).expect(200);
    // Only the three allowed changes (create, update, delete of their own role) were audited.
    expect((await auditFor(own.id)).map((e) => e.action)).toEqual([
      'role.created',
      'role.updated',
      'role.deleted',
    ]);
    expect(await auditCount()).toBe(before + 3);
    expect((await auditFor(other.id)).map((e) => e.action)).toEqual(['role.created']);
    expect(await permissionRows(other.id)).toBe(2);
  });

  it('never grants through assignment what the assigner lacks, even with a role an administrator built', async () => {
    const boss = await admin();
    const { b } = await holderOf(['roles.manage', 'users.view', 'users.roles.manage', 'users.manage_staff']);
    const strong = (
      await boss.b.post('/api/v1/admin/roles', { name: roleName(), permissions: ['audit.view'] }).expect(201)
    ).body.data;
    const target = await newStaff([]);
    const r = await b.put(`/api/v1/admin/staff/${target.id}/roles`, { roleIds: [strong.id] }).expect(403);
    expect(r.body.error.message).toBe('You cannot grant a permission you do not hold.');
    expect(
      await db.select().from(staffAccountRoles).where(eq(staffAccountRoles.staffAccountId, target.id)),
    ).toHaveLength(0);
  });

  it('keeps admin fixed, built-in roles undeletable, and the active administrators unchanged', async () => {
    const { b } = await admin();
    const adminRole = await roleId('admin');
    const moderatorRole = await roleId('moderator');
    const admins = await activeAdmins();
    for (const body of [{ name: 'Superuser' }, { permissions: [] }, { permissions: ['users.view'] }]) {
      const r = await b.patch(`/api/v1/admin/roles/${adminRole}`, body).expect(409);
      expect(r.body.error.code).toBe('role_built_in');
    }
    for (const id of [adminRole, moderatorRole]) {
      const r = await b.delete(`/api/v1/admin/roles/${id}`).expect(409);
      expect(r.body.error.code).toBe('role_built_in');
    }
    const [adminRow] = await db.select().from(roles).where(eq(roles.id, adminRole));
    expect(adminRow).toMatchObject({ slug: 'admin', name: 'Administrator', isSystem: true });
    expect(await permissionRows(adminRole)).toBe(0);
    expect(await activeAdmins()).toBe(admins);
    expect(await auditFor(adminRole)).toHaveLength(0);
    await b.get('/api/v1/admin/staff').expect(200);
    // Moderator is built in only against deletion (F1): it can be renamed, and renamed back.
    await b.patch(`/api/v1/admin/roles/${moderatorRole}`, { name: 'Moderators' }).expect(200);
    const back = await b.patch(`/api/v1/admin/roles/${moderatorRole}`, { name: 'Moderator' }).expect(200);
    expect(back.body.data).toMatchObject({ slug: 'moderator', name: 'Moderator', isSystem: true });
  });

  it('refuses to delete a role staff hold or an open invitation offers; deletes it once unused', async () => {
    const { b } = await admin();
    const r = (
      await b.post('/api/v1/admin/roles', { name: roleName(), permissions: ['events.view'] }).expect(201)
    ).body.data;
    const holder = await newStaff([r.slug]);
    const held = await b.delete(`/api/v1/admin/roles/${r.id}`).expect(409);
    expect(held.body.error.code).toBe('role_in_use');
    const listed = (await b.get('/api/v1/admin/roles').expect(200)).body.data;
    expect(listed.find((x: { id: string }) => x.id === r.id).staffCount).toBe(1);
    await b.put(`/api/v1/admin/staff/${holder.id}/roles`, { roleIds: [] }).expect(200);

    const email = uniqueEmail('invitee');
    await b
      .post('/api/v1/admin/staff/invitations', { email, name: 'Invited Person', roleIds: [r.id] })
      .expect(201);
    const offered = await b.delete(`/api/v1/admin/roles/${r.id}`).expect(409);
    expect(offered.body.error.code).toBe('role_in_use');
    // An expired invitation no longer blocks it.
    await db
      .update(staffInvitations)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(staffInvitations.email, email));
    await b.delete(`/api/v1/admin/roles/${r.id}`).expect(200);
    expect(await db.select().from(roles).where(eq(roles.id, r.id))).toHaveLength(0);
    expect(await permissionRows(r.id)).toBe(0);
    const entries = await auditFor(r.id);
    expect(entries.map((e) => e.action)).toEqual(['role.created', 'role.deleted']);
    expect(entries[1]).toMatchObject({ data: { slug: r.slug, name: r.name, permissions: ['events.view'] } });
    await b.delete(`/api/v1/admin/roles/${r.id}`).expect(404);
  });

  it('applies a permission change at the holder’s next request, without ending their session', async () => {
    const boss = await admin();
    const { role, a, b } = await holderOf(['users.view']);
    await b.get('/api/v1/admin/audit-logs').expect(403);
    const sessionIds = async () =>
      (await db.select().from(staffSessions).where(eq(staffSessions.staffAccountId, a.id))).map((s) => s.id);
    const before = await sessionIds();
    await boss.b
      .patch(`/api/v1/admin/roles/${role.id}`, { permissions: ['users.view', 'audit.view'] })
      .expect(200);
    await b.get('/api/v1/admin/audit-logs').expect(200);
    const state = await b.get('/api/v1/admin/auth/session').expect(200);
    expect(state.body.data.staff.permissions).toEqual(expect.arrayContaining(['audit.view', 'users.view']));
    await boss.b.patch(`/api/v1/admin/roles/${role.id}`, { permissions: ['users.view'] }).expect(200);
    await b.get('/api/v1/admin/audit-logs').expect(403);
    expect(await sessionIds()).toEqual(before);
    const updates = (await auditFor(role.id)).filter((e) => e.action === 'role.updated');
    expect(updates.map((e) => e.data)).toEqual([
      {
        slug: role.slug,
        permissions: {
          before: ['users.view'],
          after: ['audit.view', 'users.view'],
          added: ['audit.view'],
          removed: [],
        },
      },
      {
        slug: role.slug,
        permissions: {
          before: ['audit.view', 'users.view'],
          after: ['users.view'],
          added: [],
          removed: ['audit.view'],
        },
      },
    ]);
    // A change that changes nothing records nothing.
    await boss.b
      .patch(`/api/v1/admin/roles/${role.id}`, { permissions: ['users.view'], name: role.name })
      .expect(200);
    expect((await auditFor(role.id)).filter((e) => e.action === 'role.updated')).toHaveLength(2);
    // A rename is audited with before and after, and keeps the slug.
    const renamed = roleName();
    const res = await boss.b.patch(`/api/v1/admin/roles/${role.id}`, { name: renamed }).expect(200);
    expect(res.body.data).toMatchObject({ slug: role.slug, name: renamed, staffCount: 1 });
    expect((await auditFor(role.id)).at(-1)).toMatchObject({
      action: 'role.updated',
      data: { slug: role.slug, name: { before: role.name, after: renamed } },
    });
  });

  it('answers 404 for an unknown role, 400 for a bad id or an empty change, 403 without roles.manage', async () => {
    const { b } = await admin();
    const missing = '0192f0c8-0000-7000-8000-000000000000';
    await b.patch(`/api/v1/admin/roles/${missing}`, { name: roleName() }).expect(404);
    await b.delete(`/api/v1/admin/roles/${missing}`).expect(404);
    await b.patch('/api/v1/admin/roles/not-a-uuid', { name: roleName() }).expect(400);
    await b.delete('/api/v1/admin/roles/not-a-uuid').expect(400);
    const r = (await b.post('/api/v1/admin/roles', { name: roleName(), permissions: [] }).expect(201)).body
      .data;
    await b.patch(`/api/v1/admin/roles/${r.id}`, {}).expect(400);
    const { b: mod } = await moderator();
    await mod.patch(`/api/v1/admin/roles/${r.id}`, { name: roleName() }).expect(403);
    await mod.delete(`/api/v1/admin/roles/${r.id}`).expect(403);
    await mod.post('/api/v1/admin/roles', { name: roleName(), permissions: [] }).expect(403);
    await request(app).delete(`/api/v1/admin/roles/${r.id}`).expect(401);
  });
});

// S1.3a-P10a (master plan §6.1 mandatory security checks): evidence for what the first role tests did not
// cover. Tests only; a failure here is a defect to report, not to fix within this part.
describe('roles: security verification (S1.3a-P10a)', () => {
  const roleName = () =>
    `Role ${randomToken()
      .slice(0, 8)
      .replace(/[^A-Za-z0-9]/g, 'x')}`;
  const auditFor = (subjectId: string) =>
    db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.subjectId, subjectId))
      .orderBy(sql`id`);
  async function holderOf(keys: string[]) {
    const slug = `t_${randomToken()
      .slice(0, 10)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, 'x')}`;
    const [r] = await db.insert(roles).values({ slug, name: roleName() }).returning();
    for (const key of keys) await db.execute(sql`insert into role_permissions values (${r!.id}, ${key})`);
    const a = await newStaff([r!.slug]);
    return { role: r!, a };
  }

  it('answers 401 to every role route without a session, and changes nothing', async () => {
    const { b } = await admin();
    const r = (await b.post('/api/v1/admin/roles', { name: roleName(), permissions: [] }).expect(201)).body
      .data;
    const anon = request(app);
    await anon.get('/api/v1/admin/permissions').expect(401);
    await anon.get('/api/v1/admin/roles').expect(401);
    await anon.post('/api/v1/admin/roles').send({ name: roleName(), permissions: [] }).expect(401);
    await anon.patch(`/api/v1/admin/roles/${r.id}`).send({ name: roleName() }).expect(401);
    await anon.delete(`/api/v1/admin/roles/${r.id}`).expect(401);
    const [row] = await db.select().from(roles).where(eq(roles.id, r.id));
    expect(row!.name).toBe(r.name);
    expect((await auditFor(r.id)).map((e) => e.action)).toEqual(['role.created']);
  });

  it('keeps passwords, tokens, cookies and raw addresses out of role audit entries', async () => {
    const { a, b } = await admin();
    const created = (
      await b.post('/api/v1/admin/roles', { name: roleName(), permissions: ['audit.view'] }).expect(201)
    ).body.data;
    await b.post('/api/v1/admin/auth/confirm-password', { password: PASSWORD }).expect(200);
    await b
      .patch(`/api/v1/admin/roles/${created.id}`, { name: roleName(), permissions: ['events.view'] })
      .expect(200);
    await b.delete(`/api/v1/admin/roles/${created.id}`).expect(200);
    const entries = await auditFor(created.id);
    expect(entries.map((e) => e.action)).toEqual(['role.created', 'role.updated', 'role.deleted']);
    const cookie = (await db.select().from(staffSessions).where(eq(staffSessions.staffAccountId, a.id)))[0]!;
    const secrets = [PASSWORD, b.csrf, cookie.id];
    for (const e of entries) {
      // Only the documented fields, and nothing secret anywhere in the row.
      expect(Object.keys(e.data as object).sort()).toEqual(
        e.action === 'role.updated' ? ['name', 'permissions', 'slug'] : ['name', 'permissions', 'slug'],
      );
      const text = JSON.stringify(e);
      for (const s of secrets) expect(text).not.toContain(s);
      expect(text).not.toMatch(/127\.0\.0\.1|::1|::ffff/);
      expect(e).toMatchObject({ actorType: 'staff', actorId: a.id, subjectType: 'role' });
    }
  });

  it('ignores body fields the API does not accept: no built-in flag, no chosen slug', async () => {
    const { b } = await admin();
    const name = roleName();
    const res = await b
      .post('/api/v1/admin/roles', { name, permissions: [], isSystem: true, slug: 'admin', id: randomUUID() })
      .expect(201);
    expect(res.body.data).toMatchObject({ isSystem: false, slug: name.toLowerCase().replace(/ /g, '_') });
    // A later edit cannot make it built in or change its slug either.
    const edited = await b
      .patch(`/api/v1/admin/roles/${res.body.data.id}`, { name: roleName(), isSystem: true, slug: 'x_y' })
      .expect(200);
    expect(edited.body.data).toMatchObject({ isSystem: false, slug: res.body.data.slug });
    await b.delete(`/api/v1/admin/roles/${res.body.data.id}`).expect(200);
  });

  it('validates names and permission lists at their boundaries', async () => {
    const { b } = await admin();
    // The unique part comes first: slugs keep only 40 characters, and roles persist between test runs.
    const sixty = `R${randomToken()
      .slice(0, 8)
      .replace(/[^A-Za-z0-9]/g, 'x')}${'a'.repeat(51)}`;
    expect(sixty).toHaveLength(60);
    await b.post('/api/v1/admin/roles', { name: sixty, permissions: [] }).expect(201);
    const bad: object[] = [
      { name: `${sixty}b`, permissions: [] }, // 61 characters
      { name: '     ', permissions: [] }, // only spaces
      { name: ' a ', permissions: [] }, // 1 character after trimming
      { name: 12345, permissions: [] },
      { name: roleName(), permissions: 'audit.view' },
      { name: roleName(), permissions: [42] },
      { name: roleName(), permissions: Array.from({ length: PERMISSIONS.length + 1 }, () => 'audit.view') },
      { name: roleName(), permissions: ['AUDIT.VIEW'] },
      { name: roleName(), permissions: ['audit.view '] },
    ];
    for (const body of bad) {
      const r = await b.post('/api/v1/admin/roles', body);
      expect([r.status, r.body.error?.code], JSON.stringify(body).slice(0, 80)).toEqual([
        400,
        'validation_failed',
      ]);
    }
    // Every key at once is accepted; surrounding spaces in the name are trimmed.
    const all = await b
      .post('/api/v1/admin/roles', { name: `  ${roleName()}  `, permissions: [...PERMISSIONS] })
      .expect(201);
    expect(all.body.data.name).toBe(all.body.data.name.trim());
    expect(all.body.data.permissions).toHaveLength(PERMISSIONS.length);
    const raw = await request(app)
      .post('/api/v1/admin/roles')
      .set('x-csrf-token', b.csrf)
      .set('Content-Type', 'application/json')
      .set('Cookie', '')
      .send('{"name": ');
    expect(raw.status).toBeGreaterThanOrEqual(400);
    expect(raw.status).toBeLessThan(500);
  });

  it('applies a change to every session of the holder, not only one', async () => {
    const boss = await admin();
    const { role, a } = await holderOf(['users.view']);
    const one = await staffSignIn(a);
    const two = await staffSignIn(a);
    await one.get('/api/v1/admin/audit-logs').expect(403);
    await two.get('/api/v1/admin/audit-logs').expect(403);
    await boss.b
      .patch(`/api/v1/admin/roles/${role.id}`, { permissions: ['users.view', 'audit.view'] })
      .expect(200);
    await one.get('/api/v1/admin/audit-logs').expect(200);
    await two.get('/api/v1/admin/audit-logs').expect(200);
    await boss.b.patch(`/api/v1/admin/roles/${role.id}`, { permissions: ['users.view'] }).expect(200);
    await one.get('/api/v1/admin/audit-logs').expect(403);
    await two.get('/api/v1/admin/audit-logs').expect(403);
    // Neither session ended.
    await one.get('/api/v1/admin/staff').expect(200);
    await two.get('/api/v1/admin/staff').expect(200);
  });

  it('serialises concurrent edits of one role: both apply in turn and the audit trail chains', async () => {
    const one = await admin();
    const two = await admin();
    const r = (await one.b.post('/api/v1/admin/roles', { name: roleName(), permissions: [] }).expect(201))
      .body.data;
    const results = await Promise.all([
      one.b.patch(`/api/v1/admin/roles/${r.id}`, { permissions: ['audit.view'] }),
      two.b.patch(`/api/v1/admin/roles/${r.id}`, { permissions: ['events.view'] }),
    ]);
    expect(results.map((x) => x.status)).toEqual([200, 200]);
    const updates = (await auditFor(r.id)).filter((e) => e.action === 'role.updated');
    expect(updates).toHaveLength(2);
    const [first, second] = updates.map(
      (e) => (e.data as { permissions: { before: string[]; after: string[] } }).permissions,
    );
    expect(first!.before).toEqual([]);
    expect(second!.before).toEqual(first!.after); // the second saw the first's result (row lock)
    const [{ rows }] = [
      await db.execute<{ k: string }>(
        sql`select permission_key as k from role_permissions where role_id = ${r.id}`,
      ),
    ];
    expect(rows.map((x) => x.k)).toEqual(second!.after);
  });

  it('deletes a role once when two deletions race', async () => {
    const one = await admin();
    const two = await admin();
    const r = (await one.b.post('/api/v1/admin/roles', { name: roleName(), permissions: [] }).expect(201))
      .body.data;
    const results = await Promise.all([
      one.b.delete(`/api/v1/admin/roles/${r.id}`),
      two.b.delete(`/api/v1/admin/roles/${r.id}`),
    ]);
    expect(results.map((x) => x.status).sort()).toEqual([200, 404]);
    expect((await auditFor(r.id)).filter((e) => e.action === 'role.deleted')).toHaveLength(1);
  });

  // Found defect D-1 in S1.3a-P10a (500 when a role was deleted between the grant check and the insert); fixed
  // in S1.3a-P10b by running assertCanGrant inside the transaction with a KEY SHARE lock on the roles.
  it('never leaves a staff member holding a deleted role when deletion races assignment', async () => {
    const one = await admin();
    const two = await admin();
    const statuses: string[] = [];
    for (let i = 0; i < 8; i++) {
      const r = (await one.b.post('/api/v1/admin/roles', { name: roleName(), permissions: [] }).expect(201))
        .body.data;
      const target = await newStaff([]);
      const [del, assign] = await Promise.all([
        one.b.delete(`/api/v1/admin/roles/${r.id}`),
        two.b.put(`/api/v1/admin/staff/${target.id}/roles`, { roleIds: [r.id] }),
      ]);
      statuses.push(`${del.status}/${assign.status}`);
      const exists = (await db.select().from(roles).where(eq(roles.id, r.id))).length === 1;
      const held = await db
        .select()
        .from(staffAccountRoles)
        .where(eq(staffAccountRoles.staffAccountId, target.id));
      // Consistent end states only: deleted and not held, or kept and held (deletion refused as in use).
      if (del.status === 200) {
        expect(exists).toBe(false);
        expect(held).toHaveLength(0);
      } else {
        expect(del.status).toBe(409);
        expect(exists).toBe(true);
      }
      // No server error, whichever wins.
      expect(assign.status, `assignment answered ${assign.status}`).toBeLessThan(500);
      expect(del.status).toBeLessThan(500);
    }
    expect(statuses).toHaveLength(8);
    // Only the two clean outcomes: the deletion wins (assignment: 400 unknown role) or the assignment wins
    // (deletion: 409 in use).
    for (const s of statuses) expect(['200/400', '409/200']).toContain(s);
  });

  it('never stores an invitation offering a deleted role when deletion races the invitation (D-1)', async () => {
    const one = await admin();
    const two = await admin();
    for (let i = 0; i < 8; i++) {
      const r = (await one.b.post('/api/v1/admin/roles', { name: roleName(), permissions: [] }).expect(201))
        .body.data;
      const email = uniqueEmail('race-invite');
      const [del, invite] = await Promise.all([
        one.b.delete(`/api/v1/admin/roles/${r.id}`),
        two.b.post('/api/v1/admin/staff/invitations', { email, name: 'Race Invitee', roleIds: [r.id] }),
      ]);
      expect(`${del.status}/${invite.status}`, 'deletion/invitation').toMatch(/^(200\/400|409\/201)$/);
      const exists = (await db.select().from(roles).where(eq(roles.id, r.id))).length === 1;
      const offered = await db.execute(sql`
        select 1 from staff_invitation_roles sir join staff_invitations si on si.id = sir.invitation_id
        where si.email = ${email} and sir.role_id = ${r.id}`);
      if (del.status === 200) {
        expect(exists).toBe(false);
        expect(offered.rows).toHaveLength(0);
        // The refused invitation was not stored at all.
        expect(
          await db.select().from(staffInvitations).where(eq(staffInvitations.email, email)),
        ).toHaveLength(0);
      } else {
        expect(exists).toBe(true);
        expect(offered.rows).toHaveLength(1);
      }
    }
  });
});

describe('general settings (S2)', () => {
  it('protects reads and writes, validates input, refreshes the public cache and audits changes', async () => {
    const path = '/api/v1/admin/settings/general';
    await request(app).get(path).expect(401);
    const observer = await moderator();
    await observer.b.get(path).expect(403);
    const { a, b } = await admin();
    const current = (await b.get(path).expect(200)).body.data;
    await request(app).get('/api/v1/site').expect(200);
    await b.put(path, { ...current, timeZone: 'Not/AZone' }).expect(400);
    await b.put(path, { ...current, extra: 'not accepted' }).expect(400);
    try {
      const appearance = {
        primary: '#622881',
        hero: '#193024',
        button: '#304171',
        field: '#ffefec',
        secondary: '#fdd361',
        navigation: '#191224',
        footer: '#101933',
      };
      await b.put(path, { ...current, appearance: { ...appearance, primary: 'url(invalid)' } }).expect(400);
      await b.put(path, { ...current, appearance, tagline: 'Test tagline' }).expect(200);
      const site = await request(app).get('/api/v1/site').expect(200);
      expect(site.body.data).toMatchObject({ appearance, tagline: 'Test tagline' });
      const [event] = await db
        .select()
        .from(auditLogs)
        .where(and(eq(auditLogs.actorId, a.id), eq(auditLogs.action, 'settings.updated')));
      expect(event?.data).toMatchObject({ group: 'general', fields: expect.arrayContaining(['tagline']) });
      expect(event?.data).not.toHaveProperty('tagline');
    } finally {
      await b.put(path, current).expect(200);
    }
  });
});

describe('maintenance mode (S2)', () => {
  it('guards the switch and issues read-only links revoked across maintenance periods', async () => {
    const path = '/api/v1/admin/settings/maintenance';
    const issue = path + '/preview';
    const session = '/api/v1/auth/session';
    const observer = await moderator();
    await observer.b.put(path, { enabled: true }).expect(403);
    await observer.b.post(issue).expect(403);
    const { b } = await admin();
    await b.put(path, { enabled: 'true' }).expect(400);
    await b.post(issue).expect(409);
    try {
      await b.put(path, { enabled: true }).expect(200);
      await b.get(path).expect(200, { data: { enabled: true } });
      await request(app).get('/api/v1/health/live').expect(200);
      await request(app).get(session).expect('Retry-After', '60').expect(503);
      const site = await request(app).get('/api/v1/site').expect(200);
      expect(site.body.data).toMatchObject({ maintenance: true, preview: false });
      const link = await b.post(issue).expect('Cache-Control', 'no-store').expect(200);
      const token = new URL(link.body.data.url).hash.slice('#preview='.length);
      const auth = 'Bearer ' + token;
      await request(app)
        .get(session)
        .set('Authorization', auth + 'x')
        .expect(503);
      await request(app).get(session).set('Authorization', auth).expect(200);
      await request(app).post('/api/v1/auth/register').set('Authorization', auth).expect(503);
      await b.put(path, { enabled: false }).expect(200);
      await request(app).get(session).expect(200);
      await b.put(path, { enabled: true }).expect(200);
      await request(app).get(session).set('Authorization', auth).expect(503);
    } finally {
      await b.put(path, { enabled: false }).expect(200);
    }
  });
});

it('restricts and audits clearing public settings', async () => {
  const path = '/api/v1/admin/settings/cache/clear';
  await (await moderator()).b.post(path).expect(403);
  const { a, b } = await admin();
  await b.post(path).expect(200, { data: { cleared: true } });
  const events = await db
    .select()
    .from(auditLogs)
    .where(and(eq(auditLogs.actorId, a.id), eq(auditLogs.action, 'settings.cache_cleared')));
  expect(events).toHaveLength(1);
});

it('strips metadata, approves real images, protects draft destinations and blocks deletion in use', async () => {
  const { b } = await admin();
  const media = '/api/v1/admin/media';
  const dest = '/api/v1/admin/destinations';
  const publicDest = '/api/v1/destinations';
  const slug = 'test-' + randomUUID();
  const sample = await sharp({ create: { width: 24, height: 12, channels: 3, background: '#334455' } })
    .jpeg()
    .withMetadata()
    .toBuffer();
  await b.get('/api/v1/admin/settings/storage').expect(200);
  await b.post(media).field('alt', 'Invalid').attach('image', Buffer.from('fake'), 'fake.jpg').expect(400);
  const uploaded = await b
    .post(media)
    .field('alt', 'Mountain road')
    .attach('image', sample, 'test.jpg')
    .expect(200);
  const imageId = uploaded.body.data.id;
  const image = '/api/v1/media/' + imageId + '/image';
  await request(app).get(image).expect(404);
  const body = {
    name: slug,
    slug,
    province: 'Bagmati',
    district: 'Kathmandu',
    locality: 'Kathmandu',
    description: 'A test destination',
    latitude: 27.7,
    longitude: 85.3,
    facts: [],
    imageId,
    published: false,
  };
  await b.post(dest, body).expect(409);
  const generalPath = '/api/v1/admin/settings/general';
  const original = (await b.get(generalPath).expect(200)).body.data;
  const front = {
    images: { banner: imageId },
    labels: { primary: 'Find rides' },
    links: { primary: 'routes' },
  };
  await b.put(generalPath, { ...original, front }).expect(409);
  await b.post(media + '/' + imageId + '/approve').expect(200);
  try {
    await b
      .put(generalPath, { ...original, front: { links: { primary: 'https://example.org' } } })
      .expect(400);
    await b.put(generalPath, { ...original, front }).expect(200);
    expect((await request(app).get('/api/v1/site').expect(200)).body.data).toMatchObject({
      front,
      frontMedia: [{ id: imageId, alt: 'Mountain road' }],
    });
    await b.delete(media + '/' + imageId).expect(409);
  } finally {
    await b.put(generalPath, original).expect(200);
  }
  const served = await request(app).get(image).expect(200);
  const info = await sharp(served.body).metadata();
  expect(info.format).toBe('webp');
  expect(info.exif).toBeUndefined();
  await b.post(dest, { ...body, latitude: 0 }).expect(400);
  const id = (await b.post(dest, body).expect(200)).body.data.id;
  await request(app)
    .get(publicDest + '/' + slug)
    .expect(404);
  await b.delete(media + '/' + imageId).expect(409);
  await b.put(dest + '/' + id, { ...body, published: true }).expect(200);
  const result = await request(app).get(publicDest).query({ q: slug, province: 'Bagmati' }).expect(200);
  expect(result.body.data).toMatchObject([{ slug, alt: 'Mountain road' }]);
  await b.delete(dest + '/' + id).expect(409);
  await b.put(dest + '/' + id, body).expect(200);
  await b.delete(dest + '/' + id).expect(200);
  await b.delete(media + '/' + imageId).expect(200);
  await request(app).get(image).expect(404);
});

it('keeps claim decisions independent, private and protected against self-review and races', async () => {
  const u = await rider();
  await request(app)
    .post('/api/v1/auth/email/verify')
    .send({ token: tokenFrom(mails, u.email, '/verify-email') })
    .expect(200);
  const person = browser(app);
  person.keep(await person.post('/api/v1/auth/login', { email: u.email, password: PASSWORD }).expect(200));
  const mine = '/api/v1/me/verification-claims';
  const queue = '/api/v1/admin/verification-claims';
  const application = { kind: 'contributor', evidence: 'Example of previously published work' };
  const id = (await person.post(mine, application).expect(200)).body.data.id;
  await person.post(mine, application).expect(409);
  await person.post(mine, { ...application, kind: 'organizer' }).expect(200);
  const own = await admin();
  const link = '/api/v1/admin/auth/rider-link';
  await own.b.post(link, { email: u.email, password: PASSWORD }).expect(200);
  const decision = queue + '/' + id + '/decision';
  await own.b.post(decision, { status: 'approved' }).expect(403);
  await own.b.send('delete', link, { email: u.email, password: PASSWORD }).expect(200);
  await own.b.post(decision, { status: 'approved' }).expect(403);
  const reviewer = await admin();
  await reviewer.b.get(queue).expect(200);
  await reviewer.b.post(decision, { status: 'rejected', reason: 'no' }).expect(400);
  const results = await Promise.all([1, 2].map(() => reviewer.b.post(decision, { status: 'approved' })));
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  await reviewer.b.post(decision, { status: 'suspended', reason: 'Needs evidence review' }).expect(200);
  await reviewer.b.post(decision, { status: 'reinstated' }).expect(200);
  const list = await person.get(mine).expect(200);
  expect(list.body.data).toMatchObject([
    { kind: 'organizer', status: 'pending' },
    {
      status: 'approved',
      history: [{ status: 'approved' }, { status: 'suspended' }, { status: 'reinstated' }],
    },
  ]);
  expect(JSON.stringify(list.body)).not.toContain(reviewer.a.id);
});

it('publishes routes with real geometry, moderates road reports and isolates inboxes', async () => {
  const { b } = await admin();
  const key = 'road-' + randomUUID();
  async function createPlace(index: number) {
    const place = {
      name: key + index,
      slug: key + index,
      province: 'Bagmati',
      district: 'Kathmandu',
      locality: 'Kathmandu',
      description: 'A test destination',
      latitude: 27.7,
      longitude: 85.3 + index / 100,
      facts: [],
      imageId: null,
      published: true,
    };
    return (await b.post('/api/v1/admin/destinations', place).expect(200)).body.data.id as string;
  }
  const origin = await createPlace(0),
    end = await createPlace(1);
  const path = '/api/v1/admin/routes';
  const segment = {
    origin,
    end,
    km: null,
    minutes: null,
    surface: 'Paved',
    track: [
      [85.3, 27.7],
      [85.31, 27.7],
    ],
  };
  const route = {
    name: key,
    slug: key,
    difficulty: 'easy',
    season: null,
    published: true,
    segments: [segment],
  };
  await b
    .post(path, {
      ...route,
      segments: [
        {
          ...segment,
          track: [
            [27.7, 85.3],
            [27.7, 85.31],
          ],
        },
      ],
    })
    .expect(400);
  const id = (await b.post(path, route).expect(200)).body.data.id;
  const services = '/api/v1/admin/services';
  await b
    .post(services, {
      destinationId: origin,
      name: 'Test station',
      kind: 'fuel',
      latitude: 27.7,
      longitude: 85.3,
      source: 'Test source',
      confirmed: '2025-01-01',
    })
    .expect(200);
  const url = '/api/v1/routes/' + key;
  const detail = (await request(app).get(url).expect(200)).body.data;
  expect(detail.km).toBeCloseTo(0.98, 1);
  expect(detail.minutes).toBeNull();
  expect(detail.services).toHaveLength(1);
  const u = await rider();
  await request(app)
    .post('/api/v1/auth/email/verify')
    .send({ token: tokenFrom(mails, u.email, '/verify-email') })
    .expect(200);
  const person = browser(app);
  person.keep(await person.post('/api/v1/auth/login', { email: u.email, password: PASSWORD }).expect(200));
  const tripsPath = '/api/v1/me/trips';
  const date = '2027-02-01';
  const stop = {
    date,
    name: 'Morning',
    kind: 'route',
    reference: id,
    overnight: false,
    route: { id, version: 1 },
  };
  const itinerary = {
    name: 'Ride',
    start: date,
    end: date,
    plan: { motorcycle: '', notes: '', budget: 0, checklist: [], costs: [], stops: [stop] },
  };
  const tripPath = tripsPath + '/' + (await person.post(tripsPath, itinerary).expect(200)).body.data.id;
  const info = (await person.get(tripPath).expect(200)).body.data.routes;
  expect(info).toMatchObject([{ reference: id, slug: key, legs: [{ minutes: null }] }]);
  expect(info[0].legs[0]).not.toHaveProperty('track');
  const update = (changes: Record<string, unknown>) =>
    person.patch(tripPath, {
      ...itinerary,
      version: 1,
      plan: { ...itinerary.plan, stops: [{ ...stop, ...changes }] },
    });
  await update({ route: { id, version: 99 } }).expect(409);
  await update({ kind: 'segment' }).expect(409);
  await update({ kind: 'destination', reference: detail.segments[0].id }).expect(409);
  await person
    .patch(tripPath, { ...itinerary, version: 1, plan: { ...itinerary.plan, stops: [stop, stop] } })
    .expect(400);
  await update({ kind: 'segment', reference: detail.segments[0].id }).expect(200);
  expect((await person.get(tripPath).expect(200)).body.data.routes[0].reference).toBe(detail.segments[0].id);
  const matchUrl = '/api/v1/route-matches?experience=easy&hours=3&days=1&km=50&start=' + key + '0';
  expect(
    (
      await request(app)
        .get(matchUrl)
        .expect('cache-control', /no-store/)
        .expect(200)
    ).body.data,
  ).toEqual([]);
  const alt = {
    ...route,
    seasons: ['winter'],
    interests: ['heritage'],
    slug: key + '-alt',
    segments: [{ ...segment, minutes: 10 }],
  };
  await b.post(path, alt).expect(200);
  expect(
    (
      await request(app)
        .get(matchUrl)
        .expect('cache-control', /no-store/)
        .expect(200)
    ).body.data,
  ).toMatchObject([{ slug: alt.slug, minutes: 10 }]);
  expect(
    (
      await request(app)
        .get(matchUrl + '&season=summer')
        .expect(200)
    ).body.data,
  ).toEqual([]);
  expect(
    (
      await request(app)
        .get(matchUrl + '&season=winter&interest=heritage')
        .expect(200)
    ).body.data,
  ).toMatchObject([{ slug: alt.slug, interests: ['heritage'] }]);
  const mine = '/api/v1/me/road-reports';
  const input = { condition: 'dangerous', note: 'Test road conditions', observed: '2025-01-02' };
  const reportId = (
    await person.post(mine, { ...input, draft: true, segmentId: detail.segments[0].id }).expect(200)
  ).body.data.id;
  await request(app)
    .get(url + '/reports')
    .expect(200, { data: [] });
  const decision = '/api/v1/admin/road-reports/' + reportId + '/decision';
  const version = async () => (await person.get(mine).expect(200)).body.data[0].updatedAt;
  const draftPath = mine + '/' + reportId;
  const before = await version();
  const photos = draftPath + '/photos';
  const image = await sharp({ create: { width: 30, height: 20, channels: 3, background: '#2e255e' } })
    .jpeg()
    .withMetadata()
    .toBuffer();
  const outsider = await verifiedMember();
  await outsider.b.put(draftPath, { ...input, updatedAt: before }).expect(404);
  await outsider.b.delete(draftPath).expect(404);
  const photo = (
    await person
      .post(photos)
      .field('alt', 'Road bend')
      .field('credit', 'Test rider')
      .attach('image', image, 'ride.jpg')
      .expect(200)
  ).body.data.id;
  const photoPath = '/ride-photos/' + photo;
  await request(app)
    .get('/api/v1' + photoPath)
    .expect(404);
  await b.get('/api/v1/admin' + photoPath).expect(404);
  await outsider.b.get('/api/v1/me' + photoPath).expect(404);
  const ownPhoto = await person.get('/api/v1/me' + photoPath).expect(200);
  expect((await sharp(ownPhoto.body).metadata()).exif).toBeUndefined();
  expect(
    (await b.get('/api/v1/admin/road-reports').expect(200)).body.data.some(
      (r: { id: string }) => r.id === reportId,
    ),
  ).toBe(false);
  await person.put(draftPath, { ...input, updatedAt: before }).expect(409);
  await person.put(draftPath, { ...input, updatedAt: await version(), journey: [randomUUID()] }).expect(400);

  const experience = {
    bike: 'Test bike',
    cc: 200,
    days: 2,
    expenses: 2000,
    story: 'A detailed ride from the valley to the second checkpoint.',
    problems: 'Rain',
    lessons: 'Check the forecast',
    observations: { fuel: 'Fuel stop closed before sunset', hindsight: 'Carry water for the climb' },
  };
  await person
    .put(draftPath, {
      ...input,
      updatedAt: await version(),
      experience: { ...experience, observations: { fuel: 'x'.repeat(501) } },
    })
    .expect(400);
  await person.put(mine + '/' + reportId, { ...input, experience: { ...experience, days: 0 } }).expect(400);
  const extraRoute = { ...route, name: key + ' extension', slug: key + '-extension' };
  const extraId = (await b.post(path, extraRoute).expect(200)).body.data.id;
  const extraUrl = '/api/v1/routes/' + extraRoute.slug;
  const extraSegment = (await request(app).get(extraUrl).expect(200)).body.data.segments[0].id;
  await person
    .put(mine + '/' + reportId, {
      ...input,
      updatedAt: await version(),
      journey: [detail.segments[0].id, extraSegment],
      experience,
      note: 'Revised test conditions',
    })
    .expect(200);
  await b.get('/api/v1/admin' + photoPath).expect(200);
  await request(app)
    .get('/api/v1' + photoPath)
    .expect(404);
  await person.delete(photos + '/' + photo).expect(404);
  await person.put(draftPath, { ...input, draft: true, updatedAt: await version() }).expect(409);
  await person.delete(draftPath).expect(404);
  await b.post(decision, { status: 'published', updatedAt: before }).expect(409);
  await b.post(decision, { status: 'published', updatedAt: await version() }).expect(400);
  await b
    .post(decision, { status: 'published', photosReviewed: true, updatedAt: await version() })
    .expect(200);
  await request(app)
    .get('/api/v1' + photoPath)
    .expect('Content-Type', /image\/webp/)
    .expect(200);
  const published = (
    await request(app)
      .get(url + '/reports')
      .expect(200)
  ).body.data;
  expect(published).toMatchObject([
    {
      experience,
      photos: [{ credit: 'Test rider' }],
      journey: [
        { id: detail.segments[0].id, route: key },
        { id: extraSegment, route: extraRoute.name },
      ],
      supportingRiders: 0,
      outdated: true,
      status: 'published',
      note: 'Revised test conditions',
    },
  ]);
  await person.put(mine + '/' + reportId, input).expect(404);
  const flag = mine + '/' + reportId + '/flag';
  const concern = { kind: 'dangerous' };
  await person.post(flag, concern).expect(404);
  const first = await verifiedMember();
  for (const condition of ['dangerous', 'dangerous', 'rough']) {
    const peer = (
      await first.b.post(mine, { ...input, condition, segmentId: detail.segments[0].id }).expect(200)
    ).body.data.id;
    const v = (await first.b.get(mine).expect(200)).body.data.find((r: { id: string }) => r.id === peer);
    await b
      .post('/api/v1/admin/road-reports/' + peer + '/decision', {
        status: 'published',
        updatedAt: v.updatedAt,
      })
      .expect(200);
  }
  expect(
    (
      await request(app)
        .get(url + '/reports')
        .expect(200)
    ).body.data.find((r: { id: string }) => r.id === reportId),
  ).toMatchObject({ supportingRiders: 1, conflictingRiders: 1 });
  await first.b.post(flag, concern).expect(200);
  await first.b.post(flag, concern).expect(409);
  expect((await first.b.post('/api/v1/me/export').expect(200)).body.data.submittedFlags).toMatchObject([
    { reportId, kind: 'dangerous' },
  ]);
  expect((await person.post('/api/v1/me/export').expect(200)).body.data.submittedFlags).toEqual([]);
  for (let i = 0; i < 2; i++) await (await verifiedMember()).b.post(flag, { kind: 'misleading' }).expect(200);
  const queued = (await b.get('/api/v1/admin/road-reports').expect(200)).body.data.find(
    (r: { id: string }) => r.id === reportId,
  );
  expect(queued).toMatchObject({ openFlags: 3, dangerFlags: 1 });
  expect(
    (
      await request(app)
        .get(url + '/reports')
        .expect(200)
    ).body.data[0],
  ).not.toHaveProperty('openFlags');
  expect((await b.get('/api/v1/admin/overview').expect(200)).body.data.flagged).toBeGreaterThan(0);
  await b.post(decision, { status: 'published', updatedAt: published[0].updatedAt }).expect(409);
  await b
    .post(decision, { status: 'published', photosReviewed: true, updatedAt: queued.updatedAt })
    .expect(200);
  expect(
    (await b.get('/api/v1/admin/road-reports').expect(200)).body.data.some(
      (r: { id: string }) => r.id === reportId,
    ),
  ).toBe(false);
  const inbox = '/api/v1/me/notifications';
  expect((await first.b.get(inbox).expect(200)).body.data[0]).toMatchObject({
    kind: 'report_flag',
    subjectId: reportId,
    status: 'published',
  });
  const notices = (await person.get(inbox).expect(200)).body.data;
  expect(notices[0].subjectId).toBe(reportId);
  await person.post(inbox + '/' + notices[0].id + '/read').expect(200);
  const other = await rider(),
    second = browser(app);
  second.keep(
    await second.post('/api/v1/auth/login', { email: other.email, password: PASSWORD }).expect(200),
  );
  await second.post(inbox + '/' + notices[0].id + '/read').expect(404);
  expect(
    (
      await request(app)
        .get(extraUrl + '/reports')
        .expect(200)
    ).body.data,
  ).toEqual([]);
  await b.put(path + '/' + extraId, { ...extraRoute, version: 1 }).expect(409);
  await b
    .put(path + '/' + extraId, {
      ...extraRoute,
      version: 1,
      published: false,
      segments: [{ ...segment, id: extraSegment }],
    })
    .expect(200);
  await request(app)
    .get('/api/v1' + photoPath)
    .expect(404);
  expect(
    (
      await request(app)
        .get(url + '/reports')
        .expect(200)
    ).body.data.some((x: { id: string }) => x.id === reportId),
  ).toBe(false);
  await person
    .post(mine, { ...input, segmentId: detail.segments[0].id, journey: [extraSegment] })
    .expect(400);
  await b.put(path + '/' + id, { ...route, version: 1 }).expect(409);
  await b
    .put(path + '/' + id, {
      ...route,
      version: 1,
      segments: [{ ...segment, id: detail.segments[0].id }],
      published: false,
    })
    .expect(200);
  expect((await person.get(tripPath).expect(200)).body.data.routes).toEqual([]);
  await person.patch(tripPath, { ...itinerary, version: 2 }).expect(409);
  await person.delete(tripPath).expect(200);
  const serviceId = detail.services[0].id;
  const publicNotes = '/api/v1/services/' + serviceId + '/observations';
  const ownNotes = '/api/v1/me/service-observations';
  const reviewNotes = '/api/v1/admin/service-observations';
  const note = { observed: '2026-01-01', note: 'Pump was open at noon.' };
  await person.post(ownNotes, { ...note, serviceId, observed: '2999-01-01' }).expect(400);
  await person.post(ownNotes, { ...note, serviceId: randomUUID() }).expect(404);
  const noteId = (await person.post(ownNotes, { ...note, serviceId }).expect(200)).body.data.id;
  expect((await b.get('/api/v1/admin/overview').expect(200)).body.data.serviceNotes).toBeGreaterThan(0);
  const revision = async () => (await person.get(ownNotes).expect(200)).body.data[0].updatedAt;
  const decisionPath = reviewNotes + '/' + noteId + '/decision';
  const original = await revision();
  expect((await request(app).get(publicNotes).expect(200)).body.data).toEqual([]);
  expect((await b.get(reviewNotes).expect(200)).body.data).toContainEqual(
    expect.objectContaining({ id: noteId, status: 'pending' }),
  );
  const stranger = await verifiedMember();
  expect((await stranger.b.get(ownNotes).expect(200)).body.data).toEqual([]);
  await stranger.b.put(ownNotes + '/' + noteId, { ...note, updatedAt: original }).expect(404);
  await b.post(decisionPath, { status: 'correction', updatedAt: original }).expect(400);
  await b
    .post(decisionPath, { status: 'correction', updatedAt: original, reason: 'Specify the time of day.' })
    .expect(200);
  await person.put(ownNotes + '/' + noteId, { ...note, updatedAt: original }).expect(409);
  const revised = { ...note, note: 'Fuel was available at 12 noon.' };
  await person.put(ownNotes + '/' + noteId, { ...revised, updatedAt: await revision() }).expect(200);
  await b.post(decisionPath, { status: 'published', updatedAt: original }).expect(409);
  await b.post(decisionPath, { status: 'published', updatedAt: await revision() }).expect(200);
  expect((await request(app).get(publicNotes).expect(200)).body.data).toEqual([{ id: noteId, ...revised }]);
  expect((await person.get(inbox).expect(200)).body.data[0]).toMatchObject({
    kind: 'service',
    subjectId: noteId,
    status: 'published',
  });
  expect((await person.post('/api/v1/me/export').expect(200)).body.data.serviceObservations).toMatchObject([
    { id: noteId, status: 'published' },
  ]);
  await person.put(ownNotes + '/' + noteId, { ...note, updatedAt: await revision() }).expect(404);
  const flagService = ownNotes + '/' + noteId + '/flag';
  const danger = { kind: 'dangerous' };
  await person.post(flagService, danger).expect(404);
  await stranger.b.post(flagService, { kind: 'invalid' }).expect(400);
  await stranger.b.post(flagService, danger).expect(200);
  const flaggedRevision = await revision();
  await stranger.b.post(flagService, danger).expect(409);
  await first.b.post(flagService, { kind: 'misleading' }).expect(200);
  await b.post(decisionPath, { status: 'published', updatedAt: flaggedRevision }).expect(409);
  expect((await b.get(reviewNotes).expect(200)).body.data).toContainEqual(
    expect.objectContaining({ id: noteId, openFlags: 2, dangerFlags: 1 }),
  );
  expect((await person.get(ownNotes).expect(200)).body.data[0]).not.toHaveProperty('openFlags');
  expect((await request(app).get(publicNotes).expect(200)).body.data).toEqual([{ id: noteId, ...revised }]);
  await b.post(decisionPath, { status: 'published', updatedAt: await revision() }).expect(200);
  expect((await stranger.b.get(inbox).expect(200)).body.data[0]).toMatchObject({
    kind: 'service_flag',
    subjectId: noteId,
    status: 'published',
  });
  expect(
    (await stranger.b.post('/api/v1/me/export').expect(200)).body.data.submittedServiceFlags,
  ).toMatchObject([{ observationId: noteId, kind: 'dangerous', resolvedAt: expect.any(String) }]);
  await b.post(decisionPath, { status: 'published', updatedAt: await revision() }).expect(409);
  const delivery = '/api/v1/me/inbox-preferences';
  const defaults = { roadFlags: true, serviceFlags: true };
  const chosen = { ...defaults, serviceFlags: false };
  await request(app).get(delivery).expect(401);
  await stranger.b.get(delivery).expect(200, { data: defaults });
  await stranger.b.put(delivery, { ...chosen, security: false }).expect(400);
  await stranger.b.put(delivery, chosen).expect(200, { data: chosen });
  await stranger.b.get(delivery).expect(200, { data: chosen });
  await person.get(delivery).expect(200, { data: defaults });
  expect((await stranger.b.post('/api/v1/me/export').expect(200)).body.data.notificationPreferences).toEqual([
    chosen,
  ]);
  const oldInbox = (await stranger.b.get(inbox).expect(200)).body.data;
  await stranger.b.post(flagService, danger).expect(200);
  await b
    .post(decisionPath, {
      status: 'correction',
      reason: 'Recheck the posted hours.',
      updatedAt: await revision(),
    })
    .expect(200);
  expect((await request(app).get(publicNotes).expect(200)).body.data).toEqual([]);
  expect((await stranger.b.get(inbox).expect(200)).body.data).toEqual(oldInbox);
  await stranger.b.put(delivery, defaults).expect(200);
  await stranger.b.post(flagService, danger).expect(404);
  await person.put(ownNotes + '/' + noteId, { ...revised, updatedAt: await revision() }).expect(200);
  await b.post(decisionPath, { status: 'published', updatedAt: await revision() }).expect(200);
  await b.delete(services + '/' + serviceId).expect(200);
  expect((await request(app).get(publicNotes).expect(200)).body.data).toEqual([]);
  await request(app).get(url).expect(404);
});

async function verifiedMember() {
  const u = await rider();
  await request(app)
    .post('/api/v1/auth/email/verify')
    .send({ token: tokenFrom(mails, u.email, '/verify-email') })
    .expect(200);
  const b = browser(app);
  b.keep(await b.post('/api/v1/auth/login', { email: u.email, password: PASSWORD }).expect(200));
  const username = 'test_' + randomUUID().slice(0, 8);
  await db.update(users).set({ username }).where(eq(users.id, u.id));
  return { b, username };
}

it('isolates private trips and notes, requires consent, rejects lost updates and revokes editors', async () => {
  const owner = await verifiedMember(),
    editor = await verifiedMember();
  const path = '/api/v1/me/trips';
  const form = {
    name: 'Test trip',
    start: '2027-02-01',
    end: '2027-02-02',
    plan: { motorcycle: 'Test', notes: '', budget: 1200, stops: [], checklist: [], costs: [] },
  };
  await owner.b
    .post(path, { ...form, plan: { ...form.plan, fuel: { km: 50, efficiency: 0, price: 150, litres: 10 } } })
    .expect(400);
  await owner.b
    .post(path, {
      ...form,
      plan: { ...form.plan, costs: [{ name: 'Item', planned: 20, spent: 5, category: 'invalid' }] },
    })
    .expect(400);
  const url = path + '/' + (await owner.b.post(path, form).expect(200)).body.data.id;
  await editor.b.get(url).expect(404);
  await owner.b.put(url + '/my-notes', { note: 'Private journal' }).expect(200);
  await owner.b.post(url + '/invitations', { username: editor.username, role: 'editor' }).expect(200);
  await editor.b.get(url).expect(404);
  await editor.b.post(url + '/accept').expect(200);
  const trip = (await editor.b.get(url).expect(200)).body.data;
  expect(trip.privateNote).toBe('');
  await editor.b.patch(url, { ...form, version: 1, name: 'Shared trip' }).expect(200);
  await owner.b.patch(url, { ...form, version: 1 }).expect(409);
  const current = (await owner.b.get(url).expect(200)).body.data;
  expect(current.privateNote).toBe('Private journal');
  await owner.b
    .delete(url + '/members/' + current.members.find((m: { role: string }) => m.role === 'editor').id)
    .expect(200);
  await editor.b.get(url).expect(404);
  await owner.b.delete(url).expect(200);
});
it('enforces event capacity during concurrent joins, promotes the waitlist and rechecks organizer status', async () => {
  const owner = await verifiedMember(),
    a = await verifiedMember(),
    b = await verifiedMember();
  const reviewer = await admin();
  const mine = '/api/v1/me/events';
  const event = {
    name: 'Event',
    meeting: 'Meeting point',
    description: 'Test description',
    starts: new Date(Date.now() + 86400000).toISOString(),
    capacity: 1,
    private: false,
    approval: false,
  };
  await owner.b.post(mine, event).expect(403);
  const claim = await owner.b
    .post('/api/v1/me/verification-claims', {
      kind: 'organizer',
      evidence: 'Example of event organizing work',
    })
    .expect(200);
  const review = '/api/v1/admin/verification-claims/' + claim.body.data.id + '/decision';
  await reviewer.b.post(review, { status: 'approved' }).expect(200);
  const slug = 'event-' + randomUUID();
  async function checkpoint(suffix: string) {
    const result = await reviewer.b
      .post('/api/v1/admin/destinations', {
        name: slug + suffix,
        slug: slug + suffix,
        province: 'Bagmati',
        district: 'Kathmandu',
        locality: 'Kathmandu',
        description: 'Event route checkpoint',
        latitude: 27.7,
        longitude: 85.3 + Number(suffix) / 100,
        facts: [],
        imageId: null,
        published: true,
      })
      .expect(200);
    return result.body.data.id as string;
  }
  const origin = await checkpoint('0');
  const end = await checkpoint('1');
  const routeBody = {
    slug,
    name: slug,
    difficulty: 'easy',
    season: null,
    published: false,
    segments: [
      {
        origin,
        end,
        km: 2,
        minutes: 20,
        surface: 'Paved',
        track: [
          [85.3, 27.7],
          [85.31, 27.7],
        ],
      },
    ],
  };
  const routePath = '/api/v1/admin/routes';
  const routeId = (await reviewer.b.post(routePath, routeBody).expect(200)).body.data.id;
  await owner.b.post(mine, { ...event, routeId }).expect(404);
  await reviewer.b.put(routePath + '/' + routeId, { ...routeBody, published: true, version: 1 }).expect(200);
  const url = mine + '/' + (await owner.b.post(mine, { ...event, routeId }).expect(200)).body.data.id;
  await owner.b.post(url + '/status', { action: 'publish' }).expect(200);
  const listed = await request(app).get('/api/v1/events').expect(200);
  const publishedEvent = listed.body.data.find((entry: { id: string }) => url.endsWith('/' + entry.id));
  expect(publishedEvent.route).toEqual({ slug, name: slug });
  const choices = await request(app).get('/api/v1/routes').query({ q: slug.toUpperCase() }).expect(200);
  expect(choices.body.data.map((choice: { id: string }) => choice.id)).toEqual([routeId]);
  await reviewer.b.put(routePath + '/' + routeId, { ...routeBody, version: 2 }).expect(200);
  const retired = await request(app).get('/api/v1/events').expect(200);
  const activeEvent = retired.body.data.find((entry: { id: string }) => entry.id === publishedEvent.id);
  expect(activeEvent.route).toBeNull();

  await Promise.all([a, b].map((x) => x.b.post(url + '/participation', { action: 'join' }).expect(200)));
  const roster = (await owner.b.get(url + '/participants').expect(200)).body.data;
  expect(roster.map((r: { status: string }) => r.status).sort()).toEqual(['approved', 'waitlisted']);
  const first = (await a.b.get(mine)).body.data[0].joined === 'approved' ? a : b;
  await first.b.put(url + '/route', { routeId: null }).expect(404);
  await owner.b.put(url + '/route', { routeId }).expect(404);
  await owner.b.put(url + '/route', { routeId: null }).expect(200);
  const inbox = await first.b.get('/api/v1/me/notifications').expect(200);
  expect(inbox.body.data).toEqual(
    expect.arrayContaining([expect.objectContaining({ kind: 'event', status: 'route-changed' })]),
  );
  await first.b.post(url + '/participation', { action: 'leave' }).expect(200);
  const next = first === a ? b : a;
  expect((await next.b.get(mine)).body.data[0].joined).toBe('approved');
  await reviewer.b.post(review, { status: 'suspended', reason: 'Eligibility changed' }).expect(200);
  await owner.b.post(url + '/status', { action: 'cancel' }).expect(403);
  await reviewer.b
    .post(url.replace('/me/', '/admin/') + '/cancel', { reason: 'Test event cancelled' })
    .expect(200);
});
it('reviews suggestions before publication and saves places privately', async () => {
  const rider = await verifiedMember(),
    reviewer = await admin();
  const id = (
    await rider.b
      .post('/api/v1/me/place-suggestions', {
        name: 'Test lookout',
        description: 'An example lookout',
        category: 'viewpoint',
        latitude: 27.71,
        longitude: 85.31,
        source: 'Test',
        confirmed: '2025-01-01',
      })
      .expect(200)
  ).body.data.id;
  await request(app)
    .get('/api/v1/places/' + id)
    .expect(404);
  await reviewer.b.post('/api/v1/admin/places/' + id + '/publish').expect(200);
  await request(app)
    .get('/api/v1/places/' + id)
    .expect(200);
  const saved = '/api/v1/me/saved';
  await rider.b.put(saved + '/place/' + id).expect(200);
  expect((await rider.b.get(saved)).body.data).toMatchObject([{ id }]);
  await rider.b.delete(saved + '/place/' + id).expect(200);
});

it('requires an independent expert for safety guides, invalidates edits, and keeps draft content private', async () => {
  const reviewer = await verifiedMember(),
    staff = await admin();
  const path = '/api/v1/admin/content/guide';
  const slug = 'guide-' + randomUUID();
  const body = {
    field: 'mechanical',
    slug,
    title: 'Test guide',
    body: 'Test content only',
    source: 'Test citation',
    starts: null,
    expires: null,
    position: 0,
  };
  const id = (await staff.b.post(path, body).expect(200)).body.data.id;
  const publish = path + '/' + id + '/status';
  const read = '/api/v1/content/' + slug;
  await request(app).get(read).expect(404);
  await staff.b.post(publish, { status: 'published', version: 1 }).expect(409);
  const review = '/api/v1/me/guide-reviews/' + id;
  await reviewer.b.post(review, { version: 1 }).expect(404);
  const claim = await reviewer.b
    .post('/api/v1/me/verification-claims', {
      kind: 'mechanical',
      evidence: 'Test application qualification',
    })
    .expect(200);
  const decide = '/api/v1/admin/verification-claims/' + claim.body.data.id + '/decision';
  await staff.b.post(decide, { status: 'approved' }).expect(200);
  await reviewer.b.post(review, { version: 1 }).expect(200);
  await staff.b.post(publish, { status: 'published', version: 1 }).expect(200);
  await request(app).get(read).expect(200);
  await staff.b.post(decide, { status: 'suspended', reason: 'Test suspension' }).expect(200);
  await request(app).get(read).expect(404);
  await staff.b.post(path, { ...body, id, version: 2, body: 'Modified test guide' }).expect(200);
  await staff.b.post(publish, { status: 'published', version: 3 }).expect(409);
});
it('keeps private emergency contacts isolated and allows export and withdrawal', async () => {
  const one = await verifiedMember(),
    other = await verifiedMember();
  const mine = '/api/v1/me/';
  const contacts = [{ name: 'Test contact', phone: '+977 123456789' }];
  await one.b.put(mine + 'emergency-contacts', { contacts }).expect(200);
  await other.b.get(mine + 'emergency-contacts').expect(200, { data: [] });
  const exported = await one.b.post(mine + 'export').expect(200);
  expect(exported.body.data.emergencyContacts).toEqual(contacts);
  expect(JSON.stringify(exported.body)).not.toContain('passwordHash');
  const url = mine + 'deletion-request';
  const date = (await one.b.post(url).expect(200)).body.data.earliest;
  expect(Date.parse(date)).toBeGreaterThan(Date.now() + 29 * 86400000);
  await one.b.delete(url).expect(200, { data: { earliest: null } });
});
it('sends contact messages only to the authorized staff inbox', async () => {
  const message = { email: uniqueEmail('contact'), message: 'Test message for the staff inbox' };
  const id = (await request(app).post('/api/v1/contact').send(message).expect(200)).body.data.id;
  const path = '/api/v1/admin/contact';
  await request(app)
    .get(path + '?status=new')
    .expect(401);
  const { b } = await admin();
  const list = await b.get(path + '?status=new').expect(200);
  expect(list.body.data[0]).toMatchObject({ ...message, id });
  await b.put(path + '/' + id, { status: 'done' }).expect(200);
});

it('scopes the overview to staff permissions and disables caching', async () => {
  const path = '/api/v1/admin/overview';
  await request(app).get(path).expect(401);
  const m = await moderator();
  const res = await m.b.get(path).expect(200);
  expect(res.headers['cache-control']).toContain('no-store');
  expect(res.body.data).toHaveProperty('reports');
  expect(res.body.data).not.toHaveProperty('messages');
  const a = await admin();
  expect((await a.b.get(path).expect(200)).body.data).toHaveProperty('messages');
});

it('requires route management and serializes competing ranking updates', async () => {
  const path = '/api/v1/admin/route-ranking';
  await request(app).get(path).expect(401);
  const { b } = await admin();
  const rules = (await b.get(path).expect(200)).body.data;
  await b.put(path, { ...rules, weights: { ...rules.weights, time: 99 } }).expect(400);
  const results = await Promise.all([b.put(path, rules), b.put(path, rules)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expect((await b.get(path).expect(200)).body.data.version).toBe(rules.version + 1);
});

it('keeps route preferences private, opt-in, validated, exportable and removable', async () => {
  const one = await verifiedMember(),
    other = await verifiedMember();
  const path = '/api/v1/me/route-preferences';
  const settings = { days: 2, hours: 4, km: 100, interest: 'heritage', experience: 'moderate' };
  await request(app).get(path).expect(401);
  await one.b.put(path, { ...settings, days: 0 }).expect(400);
  await one.b.put(path, settings).expect(200);
  await other.b.get(path).expect(200, { data: null });
  await one.b
    .get(path)
    .expect('cache-control', /no-store/)
    .expect(200, { data: settings });
  expect((await one.b.post('/api/v1/me/export').expect(200)).body.data.routePreferences).toEqual([
    { preferences: settings },
  ]);
  await one.b.delete(path).expect(200);
  await one.b.get(path).expect(200, { data: null });
});
