import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLogs } from '../src/common/audit/audit.table.js';
import { createStaffAccount } from '../src/modules/admin/console.js';
import { roles, staffAccounts, staffSessions, users } from '../src/modules/auth/auth.tables.js';
import { currentStep, decrypt, totpAt } from '../src/modules/auth/crypto.js';
import {
  PASSWORD,
  browser,
  cookieOf,
  expireSessions,
  tokenFrom,
  totpFor,
  uniqueEmail,
} from './auth-helpers.js';
import { buildTestApp } from './helpers.js';

const { app, database, mails, env } = buildTestApp();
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

/** Signs in through both steps (enrolling at the first sign-in) and returns the browser. */
async function staffSignIn(account: { id: string; email: string }) {
  const b = browser(app);
  const login = b.keep(
    await b.agent
      .post('/api/v1/admin/auth/login')
      .send({ email: account.email, password: PASSWORD })
      .expect(200),
  );
  if (login.body.data.mfa === 'enroll') {
    const setup = await b.post('/api/v1/admin/auth/mfa/setup').expect(200);
    secrets.set(account.id, setup.body.data.secret);
    const code = await totpFor(db, account.id, setup.body.data.secret);
    b.keep(await b.post('/api/v1/admin/auth/mfa/enable', { code }).expect(200));
  } else {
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
  it('enrols at the first sign-in; until then no staff route works', async () => {
    const a = await newStaff(['admin']);
    const b = browser(app);
    const login = b.keep(
      await b.agent.post('/api/v1/admin/auth/login').send({ email: a.email, password: PASSWORD }).expect(200),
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
    await b.post('/api/v1/admin/auth/mfa/setup').expect(409);
  });

  it('keeps an MFA-pending session short and gives a full session 15 min idle / 8 h absolute', async () => {
    const a = await newStaff(['moderator']);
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
    const first = browser(app);
    first.keep(
      await first.agent.post('/api/v1/admin/auth/login').send({ email: a.email, password: PASSWORD }),
    );
    const setup = await first.post('/api/v1/admin/auth/mfa/setup');
    const enabled = await first
      .post('/api/v1/admin/auth/mfa/enable', { code: totpAt(setup.body.data.secret, currentStep()) })
      .expect(200);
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
      .expect(200);
    expect(login.body.data.mfa).toBe('enroll');
  });
});

describe('staff sessions', () => {
  it('uses its own cookie, scoped to /api/v1/admin, HttpOnly and SameSite=Strict', async () => {
    const a = await newStaff(['moderator']);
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
