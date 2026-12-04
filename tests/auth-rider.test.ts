import { eq, inArray, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { auditLogs } from '../src/common/audit/audit.table.js';
import { loginEvents, riderSessions, riderTokens, users } from '../src/modules/auth/auth.tables.js';
import { sha256 } from '../src/modules/auth/crypto.js';
import { PASSWORD, browser, cookieOf, expireSessions, tokenFrom, uniqueEmail } from './auth-helpers.js';
import { buildTestApp } from './helpers.js';

const BREACHED = 'breached password 123';
const { app, database, mails } = buildTestApp({ breachCheck: async (p) => p === BREACHED });
const { db } = database;
afterAll(() => database.pool.end());

// A rider-write route for the tests only (the first real ones arrive with S6): proves G2 end to end.
beforeAll(() => {
  app.api.route({
    method: 'post',
    path: '/api/v1/test-only/write',
    access: 'rider-write',
    tag: 'Test',
    summary: 'test',
    response: { description: 'ok', schema: z.object({ ok: z.boolean() }) },
    handler: () => ({ ok: true }),
  });
});

async function register(email = uniqueEmail('rider'), password = PASSWORD) {
  const res = await request(app)
    .post('/api/v1/auth/register')
    .send({ displayName: 'Test Rider', email, password });
  return { res, email };
}
async function signedIn(email: string, password = PASSWORD) {
  const b = browser(app);
  b.keep(await b.agent.post('/api/v1/auth/login').send({ email, password }).expect(200));
  return b;
}
async function verifiedRider() {
  const { email } = await register();
  await request(app)
    .post('/api/v1/auth/email/verify')
    .send({ token: tokenFrom(mails, email, '/verify-email') })
    .expect(200);
  const b = await signedIn(email);
  const [u] = await db.select().from(users).where(eq(users.email, email));
  return { b, email, user: u! };
}

describe('registration (J2, SA-5)', () => {
  it('answers 202 and emails a confirmation link to the frontend origin', async () => {
    const { res, email } = await register();
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ data: { status: 'check_email' } });
    const mail = mails.find((m) => m.to === email)!;
    expect(mail.text).toMatch(/^[\s\S]*http:\/\/localhost:5273\/verify-email#token=/);
  });

  it('gives the same answer for an existing email and sends an "already registered" email instead', async () => {
    const { email } = await register();
    const again = await register(email.toUpperCase());
    expect(again.res.status).toBe(202);
    expect(again.res.body).toEqual({ data: { status: 'check_email' } });
    expect(mails.filter((m) => m.to === email).map((m) => m.subject)).toEqual([
      'Confirm your email address',
      'Someone tried to register with your email address',
    ]);
    expect(await db.select().from(users).where(eq(users.email, email))).toHaveLength(1);
  });

  it('ignores privilege fields in the request body', async () => {
    const email = uniqueEmail('escalate');
    await request(app)
      .post('/api/v1/auth/register')
      .send({
        displayName: 'Sneaky',
        email,
        password: PASSWORD,
        status: 'active',
        emailVerifiedAt: new Date(),
        role: 'admin',
        isAdmin: true,
      })
      .expect(202);
    const [u] = await db.select().from(users).where(eq(users.email, email));
    expect(u!.emailVerifiedAt).toBeNull();
    expect(u!.status).toBe('active');
  });

  it('enforces the password policy: 12–128 characters, breached passwords refused, passphrases accepted', async () => {
    const short = await register(undefined, 'a'.repeat(11));
    expect(short.res.status).toBe(400);
    expect(short.res.body.error.fields.password).toEqual(['Use at least 12 characters.']);
    expect((await register(undefined, 'a'.repeat(129))).res.status).toBe(400);
    const breached = await register(undefined, BREACHED);
    expect(breached.res.status).toBe(400);
    expect(breached.res.body.error.fields.password[0]).toMatch(/known data breach/);
    expect((await register(undefined, 'नमस्ते नेपाल यात्रा')).res.status).toBe(202);
  });

  it('stores an Argon2id hash, never the password, and the email lower-cased', async () => {
    const email = uniqueEmail('Hash').replace('hash', 'HaSh');
    await register(email);
    const [u] = await db.select().from(users).where(eq(users.email, email.toLowerCase()));
    expect(u!.passwordHash).toMatch(/^\$argon2id\$/);
    expect(u!.passwordHash).not.toContain(PASSWORD);
  });
});

describe('sign-in and sessions', () => {
  it('gives the same 401 for an unknown email and a wrong password, and records both attempts', async () => {
    const { email } = await register();
    const wrong = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: 'wrong password!!' })
      .expect(401);
    const unknown = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: uniqueEmail('nobody'), password: PASSWORD })
      .expect(401);
    expect(wrong.body.error.code).toBe('invalid_credentials');
    expect(unknown.body.error).toMatchObject({
      code: wrong.body.error.code,
      message: wrong.body.error.message,
    });
    const [u] = await db.select().from(users).where(eq(users.email, email));
    const events = await db.select().from(loginEvents).where(eq(loginEvents.accountId, u!.id));
    expect(events.map((e) => e.outcome)).toEqual(['bad_credentials']);
    expect(events[0]!.ipHmac).not.toContain('127.0.0.1');
  });

  it('sets an HttpOnly, SameSite=Strict, host-only cookie and stores only the token hash', async () => {
    const { email } = await register();
    const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(200);
    const cookie = cookieOf(res, 'mrn_session')!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).not.toMatch(/Domain=/);
    expect(cookie).not.toMatch(/Secure/); // http://localhost in tests; Secure whenever APP_URL is https
    const token = /mrn_session=([^;]+)/.exec(cookie)![1]!;
    const [row] = await db
      .select()
      .from(riderSessions)
      .where(eq(riderSessions.id, sha256(token)));
    expect(row).toBeDefined();
    expect(JSON.stringify(row)).not.toContain(token);
    expect(res.body.data.rider).not.toHaveProperty('passwordHash');
    // Idle 30 minutes, absolute 30 days (Q-27).
    const idle = row!.idleExpiresAt.getTime() - row!.createdAt.getTime();
    const absolute = row!.absoluteExpiresAt.getTime() - row!.createdAt.getTime();
    expect(Math.round(idle / 60_000)).toBe(30);
    expect(Math.round(absolute / 86_400_000)).toBe(30);
  });

  it('issues a new session id and CSRF token at every sign-in and deletes the previous session', async () => {
    const { email } = await register();
    const b = await signedIn(email);
    const firstCsrf = b.csrf;
    const [u] = await db.select().from(users).where(eq(users.email, email));
    b.keep(
      await b.agent
        .post('/api/v1/auth/login')
        .set('x-csrf-token', b.csrf)
        .send({ email, password: PASSWORD })
        .expect(200),
    );
    expect(b.csrf).not.toBe(firstCsrf);
    expect(await db.select().from(riderSessions).where(eq(riderSessions.userId, u!.id))).toHaveLength(1);
  });

  it('ends a session after the idle timeout and after the absolute lifetime', async () => {
    for (const column of ['idle', 'absolute'] as const) {
      const { email } = await register();
      const b = await signedIn(email);
      const [u] = await db.select().from(users).where(eq(users.email, email));
      await expireSessions(db, 'rider', u!.id, column);
      const res = await b.get('/api/v1/auth/session').expect(200);
      expect(res.body.data).toEqual({ rider: null, csrfToken: null });
      expect(await db.select().from(riderSessions).where(eq(riderSessions.userId, u!.id))).toHaveLength(0);
    }
  });

  it('slides the idle expiry on activity but never past the absolute expiry', async () => {
    const { email } = await register();
    const b = await signedIn(email);
    const [u] = await db.select().from(users).where(eq(users.email, email));
    await db.execute(
      sql`update rider_sessions set idle_expires_at = now() + interval '5 minutes', absolute_expires_at = now() + interval '20 minutes' where user_id = ${u!.id}`,
    );
    await b.get('/api/v1/me/profile').expect(200);
    const [s] = await db.select().from(riderSessions).where(eq(riderSessions.userId, u!.id));
    expect(s!.idleExpiresAt.getTime()).toBeGreaterThan(Date.now() + 15 * 60_000);
    expect(s!.idleExpiresAt.getTime()).toBeLessThanOrEqual(s!.absoluteExpiresAt.getTime());
  });

  it('logs out: the session row is gone and the old cookie no longer works', async () => {
    const { email } = await register();
    const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(200);
    const cookie = cookieOf(res, 'mrn_session')!.split(';')[0]!;
    const csrf = res.body.data.csrfToken;
    await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', cookie)
      .set('x-csrf-token', csrf)
      .expect(204);
    const after = await request(app).get('/api/v1/me/profile').set('Cookie', cookie).expect(401);
    expect(after.body.error.code).toBe('unauthenticated');
  });

  it('refuses a deactivated account at sign-in, and ends its sessions on the next request', async () => {
    const { email } = await register();
    const b = await signedIn(email);
    await db.update(users).set({ status: 'deactivated' }).where(eq(users.email, email));
    await b.get('/api/v1/me/profile').expect(401);
    const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(403);
    expect(res.body.error.code).toBe('account_deactivated');
  });
});

describe('CSRF token (TD-09, SA-10)', () => {
  it('refuses a state-changing request with a session but without the matching token', async () => {
    const { email } = await register();
    const b = await signedIn(email);
    const none = await b.agent.post('/api/v1/auth/logout').expect(403);
    expect(none.body.error.code).toBe('csrf_failed');
    await b.agent.post('/api/v1/auth/logout').set('x-csrf-token', 'x'.repeat(43)).expect(403);
    // Another rider's token does not fit this session.
    const other = await signedIn((await register()).email);
    await b.agent.post('/api/v1/auth/logout').set('x-csrf-token', other.csrf).expect(403);
    await b.post('/api/v1/auth/logout').expect(204);
  });

  it('returns the token from GET /auth/session and refuses foreign origins even with it', async () => {
    const { email } = await register();
    const b = await signedIn(email);
    const res = await b.get('/api/v1/auth/session').expect(200);
    expect(res.body.data.csrfToken).toBe(b.csrf);
    const evil = await b.agent
      .post('/api/v1/auth/logout')
      .set('Origin', 'https://evil.example')
      .set('x-csrf-token', b.csrf)
      .expect(403);
    expect(evil.body.error.code).toBe('csrf_failed');
  });

  it('marks every API response as not cacheable', async () => {
    const res = await request(app).get('/api/v1/auth/session').expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
  });
});

describe('email confirmation (J2, G2)', () => {
  it('lets an unconfirmed rider read but not write, then confirms with a single-use token and rotates the session', async () => {
    const { email } = await register();
    const b = await signedIn(email);
    const blocked = await b.post('/api/v1/test-only/write').expect(403);
    expect(blocked.body.error.code).toBe('email_unconfirmed');

    const token = tokenFrom(mails, email, '/verify-email');
    const before = b.csrf;
    await b.post('/api/v1/auth/email/verify', { token }).expect(200);
    b.keep(await b.get('/api/v1/auth/session'));
    expect(b.csrf).not.toBe(before);
    await b.post('/api/v1/test-only/write').expect(200);

    const reuse = await request(app).post('/api/v1/auth/email/verify').send({ token }).expect(400);
    expect(reuse.body.error.code).toBe('invalid_token');
    const [u] = await db.select().from(users).where(eq(users.email, email));
    const [entry] = await db.select().from(auditLogs).where(eq(auditLogs.subjectId, u!.id));
    expect(entry!.action).toBe('rider.email_verified');
  });

  it('voids the previous link when a new one is sent, and refuses an expired link', async () => {
    const { email } = await register();
    const first = tokenFrom(mails, email, '/verify-email');
    const b = await signedIn(email);
    await b.post('/api/v1/auth/email/resend').expect(202);
    const second = tokenFrom(mails, email, '/verify-email');
    expect(second).not.toBe(first);
    await request(app).post('/api/v1/auth/email/verify').send({ token: first }).expect(400);
    await db
      .update(riderTokens)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(riderTokens.tokenHash, sha256(second)));
    await request(app).post('/api/v1/auth/email/verify').send({ token: second }).expect(400);
  });
});

describe('password recovery (J4)', () => {
  it('gives the same answer for unknown emails and sends nothing', async () => {
    const nobody = uniqueEmail('nobody');
    const res = await request(app).post('/api/v1/auth/password/forgot').send({ email: nobody }).expect(202);
    expect(res.body).toEqual({ data: { status: 'check_email' } });
    expect(mails.some((m) => m.to === nobody)).toBe(false);
  });

  it('resets with a single-use 30-minute token, ends every session and confirms the email', async () => {
    const { email } = await register();
    const device = await signedIn(email);
    await request(app).post('/api/v1/auth/password/forgot').send({ email }).expect(202);
    const token = tokenFrom(mails, email, '/reset-password');
    const [t] = await db
      .select()
      .from(riderTokens)
      .where(eq(riderTokens.tokenHash, sha256(token)));
    expect(Math.round((t!.expiresAt.getTime() - t!.createdAt.getTime()) / 60_000)).toBe(30);

    const weak = await request(app)
      .post('/api/v1/auth/password/reset')
      .send({ token, password: 'short' })
      .expect(400);
    expect(weak.body.error.code).toBe('validation_failed');
    const newPassword = 'a brand new passphrase';
    await request(app).post('/api/v1/auth/password/reset').send({ token, password: newPassword }).expect(200);
    await device.get('/api/v1/me/profile').expect(401);
    await request(app)
      .post('/api/v1/auth/password/reset')
      .send({ token, password: 'yet another passphrase' })
      .expect(400);
    await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(401);
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: newPassword })
      .expect(200);
    expect(res.body.data.rider.emailVerified).toBe(true);
    expect(mails.filter((m) => m.to === email).at(-1)!.subject).toBe('Your password was changed');
  });

  it('refuses an expired reset token and a token of another purpose', async () => {
    const { email } = await register();
    const verifyToken = tokenFrom(mails, email, '/verify-email');
    await request(app)
      .post('/api/v1/auth/password/reset')
      .send({ token: verifyToken, password: 'a brand new passphrase' })
      .expect(400);
    await request(app).post('/api/v1/auth/password/forgot').send({ email }).expect(202);
    const token = tokenFrom(mails, email, '/reset-password');
    await db
      .update(riderTokens)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(riderTokens.tokenHash, sha256(token)));
    await request(app)
      .post('/api/v1/auth/password/reset')
      .send({ token, password: 'a brand new passphrase' })
      .expect(400);
  });

  it('accepts a reset token only once under concurrent use', async () => {
    const { email } = await register();
    await request(app).post('/api/v1/auth/password/forgot').send({ email }).expect(202);
    const token = tokenFrom(mails, email, '/reset-password');
    const results = await Promise.all(
      [1, 2, 3].map((i) =>
        request(app)
          .post('/api/v1/auth/password/reset')
          .send({ token, password: `concurrent passphrase ${i}` }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 400, 400]);
  });
});

describe('password change and devices', () => {
  it('needs the current password, ends other sessions and rotates this one', async () => {
    const { b, email, user } = await verifiedRider();
    const other = await signedIn(email);
    const wrong = await b
      .put('/api/v1/me/password', {
        currentPassword: 'not my password',
        newPassword: 'a brand new passphrase',
      })
      .expect(400);
    expect(wrong.body.error.fields.currentPassword).toBeDefined();
    const before = b.csrf;
    b.keep(
      await b
        .put('/api/v1/me/password', { currentPassword: PASSWORD, newPassword: 'a brand new passphrase' })
        .expect(200),
    );
    expect(b.csrf).not.toBe(before);
    await b.get('/api/v1/me/profile').expect(200);
    await other.get('/api/v1/me/profile').expect(401);
    const actions = (await db.select().from(auditLogs).where(eq(auditLogs.subjectId, user.id))).map(
      (a) => a.action,
    );
    expect(actions).toContain('rider.password_changed');
  });

  it('lists sessions, signs out one or all others, and answers 404 for another rider’s session', async () => {
    const { b, email } = await verifiedRider();
    const phone = await signedIn(email);
    const laptop = await signedIn(email);
    const list = await b.get('/api/v1/me/sessions').expect(200);
    expect(list.body.data).toHaveLength(3);
    expect(list.body.data.filter((s: { current: boolean }) => s.current)).toHaveLength(1);

    const stranger = await verifiedRider();
    const theirs = (await stranger.b.get('/api/v1/me/sessions')).body.data[0].id;
    await b.delete(`/api/v1/me/sessions/${theirs}`).expect(404);
    await stranger.b.get('/api/v1/me/profile').expect(200);

    const phoneId = (await phone.get('/api/v1/me/sessions')).body.data.find(
      (s: { current: boolean }) => s.current,
    ).id;
    await b.delete(`/api/v1/me/sessions/${phoneId}`).expect(204);
    await phone.get('/api/v1/me/profile').expect(401);
    await b.delete('/api/v1/me/sessions/others').expect(204);
    await laptop.get('/api/v1/me/profile').expect(401);
    await b.get('/api/v1/me/profile').expect(200);
  });

  it('needs a recent password for sensitive actions and accepts a confirmation', async () => {
    const { b, user } = await verifiedRider();
    await db.update(riderSessions).set({ confirmedAt: null }).where(eq(riderSessions.userId, user.id));
    await b.post('/api/v1/auth/confirm-password', { password: 'wrong password!!' }).expect(401);
    await b.post('/api/v1/auth/confirm-password', { password: PASSWORD }).expect(200);
    const [s] = await db.select().from(riderSessions).where(eq(riderSessions.userId, user.id));
    expect(s!.confirmedAt).not.toBeNull();
  });

  it('shows the rider their own sign-in history', async () => {
    const { b, email } = await verifiedRider();
    await request(app).post('/api/v1/auth/login').send({ email, password: 'wrong password!!' });
    const res = await b.get('/api/v1/me/login-activity').expect(200);
    expect(res.body.data.map((e: { outcome: string }) => e.outcome)).toEqual(['bad_credentials', 'success']);
  });

  it('updates the profile and refuses a taken username', async () => {
    const one = await verifiedRider();
    const two = await verifiedRider();
    const name = `rider_${Date.now() % 1e9}`;
    await one.b
      .patch('/api/v1/me/profile', { username: name, homeCity: 'Pokhara', locale: 'ne' })
      .expect(200);
    const taken = await two.b.patch('/api/v1/me/profile', { username: name }).expect(409);
    expect(taken.body.error.fields.username).toBeDefined();
    const res = await one.b.get('/api/v1/me/profile').expect(200);
    expect(res.body.data).toMatchObject({ username: name, homeCity: 'Pokhara', locale: 'ne' });
  });

  it('lets unconfirmed and suspended riders read their profile but not change it (G2, ISSUE-004)', async () => {
    const { email } = await register();
    const unconfirmed = await signedIn(email);
    await unconfirmed.get('/api/v1/me/profile').expect(200);
    const refused = await unconfirmed.patch('/api/v1/me/profile', { bio: 'not yet' }).expect(403);
    expect(refused.body.error.code).toBe('email_unconfirmed');

    const suspended = await verifiedRider();
    await db.update(users).set({ status: 'suspended' }).where(eq(users.id, suspended.user.id));
    await suspended.b.get('/api/v1/me/profile').expect(200);
    const blocked = await suspended.b
      .patch('/api/v1/me/profile', { username: 'suspended_claim' })
      .expect(403);
    expect(blocked.body.error.code).toBe('account_suspended');

    const stored = await db
      .select({ bio: users.bio, username: users.username })
      .from(users)
      .where(inArray(users.email, [email, suspended.email]));
    expect(stored).toEqual([
      { bio: null, username: null },
      { bio: null, username: null },
    ]);
  });
});

describe('audience separation (SA-2, SA-7, SA-11)', () => {
  it('never lets rider credentials or a rider session reach staff routes', async () => {
    const { b, email } = await verifiedRider();
    const login = await request(app)
      .post('/api/v1/admin/auth/login')
      .send({ email, password: PASSWORD })
      .expect(401);
    expect(login.body.error.code).toBe('invalid_credentials');
    await b.get('/api/v1/admin/staff').expect(401);
    const session = await b.get('/api/v1/admin/auth/session').expect(200);
    expect(session.body.data.staff).toBeNull();
  });

  it('never accepts a rider cookie sent to an /admin path', async () => {
    const { email } = await register();
    const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(200);
    const token = /mrn_session=([^;]+)/.exec(cookieOf(res, 'mrn_session')!)![1]!;
    await request(app).get('/api/v1/admin/staff').set('Cookie', `mrn_staff_session=${token}`).expect(401);
  });
});

describe('abuse limits (API_DESIGN §6)', () => {
  const limited = buildTestApp({ authLimits: { login: 5, register: 2, recovery: 2, secondFactor: 5 } });
  afterAll(() => limited.database.pool.end());

  it('limits sign-in attempts per email and IP', async () => {
    const email = uniqueEmail('brute');
    for (let i = 0; i < 5; i++)
      await request(limited.app)
        .post('/api/v1/auth/login')
        .send({ email, password: 'guess number ' + i })
        .expect(401);
    const res = await request(limited.app)
      .post('/api/v1/auth/login')
      .send({ email, password: 'guess number 6' })
      .expect(429);
    expect(res.body.error.code).toBe('rate_limited');
    // Another email from the same address still gets its own attempts.
    await request(limited.app)
      .post('/api/v1/auth/login')
      .send({ email: uniqueEmail('other'), password: 'guess' })
      .expect(401);
  });

  it('limits registrations per IP and recovery emails per email and IP', async () => {
    for (let i = 0; i < 2; i++)
      await request(limited.app)
        .post('/api/v1/auth/register')
        .send({ displayName: 'Spam', email: uniqueEmail('spam'), password: PASSWORD })
        .expect(202);
    await request(limited.app)
      .post('/api/v1/auth/register')
      .send({ displayName: 'Spam', email: uniqueEmail('spam'), password: PASSWORD })
      .expect(429);
    const email = uniqueEmail('flood');
    for (let i = 0; i < 2; i++)
      await request(limited.app).post('/api/v1/auth/password/forgot').send({ email }).expect(202);
    await request(limited.app).post('/api/v1/auth/password/forgot').send({ email }).expect(429);
  });

  it('keeps rider resets separate from recovery limits and preserves a token refused with 429', async () => {
    const resetApp = buildTestApp();
    try {
      const { email } = await register();
      await request(limited.app).post('/api/v1/auth/password/forgot').send({ email }).expect(202);
      const token = tokenFrom(limited.mails, email, '/reset-password');
      const resetPath = '/api/v1/auth/password/reset';

      for (let attempt = 0; attempt < 30; attempt++) {
        await request(limited.app).post(resetPath).send({ token, password: 'short' }).expect(400);
      }
      await request(limited.app).post(resetPath).send({ token, password: PASSWORD }).expect(429);
      await request(resetApp.app).post(resetPath).send({ token, password: PASSWORD }).expect(200);
    } finally {
      await resetApp.database.pool.end();
    }
  });

  it('refuses oversized input before hashing', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: uniqueEmail('big'), password: 'x'.repeat(600) })
      .expect(400);
    expect(res.body.error.code).toBe('validation_failed');
  });
});

describe('public rider profile (S1.5)', () => {
  it('returns only the five public fields and the joined month in Nepal', async () => {
    const { user } = await verifiedRider();
    const username = `rider_${user.id.replaceAll('-', '').slice(-18)}`;
    await db
      .update(users)
      .set({
        username,
        homeCity: 'Pokhara',
        bio: 'Test rider bio.',
        createdAt: new Date('2026-01-31T19:00:00Z'),
      })
      .where(eq(users.id, user.id));
    const response = await request(app).get(`/api/v1/riders/${username}`).expect(200);
    expect(response.body).toEqual({
      data: {
        displayName: user.displayName,
        username,
        homeCity: 'Pokhara',
        bio: 'Test rider bio.',
        joinedMonth: '2026-02',
      },
    });
  });

  it('returns 404 for unknown, malformed, suspended and deactivated profiles', async () => {
    const { user } = await verifiedRider();
    const username = `rider_${user.id.replaceAll('-', '').slice(-18)}`;
    await request(app).get(`/api/v1/riders/${username}`).expect(404);
    await request(app).get('/api/v1/riders/INVALID!').expect(404);
    for (const status of ['suspended', 'deactivated'] as const) {
      await db
        .update(users)
        .set({ username, status, statusReason: 'Test fixture' })
        .where(eq(users.id, user.id));
      await request(app).get(`/api/v1/riders/${username}`).expect(404);
    }
  });
});

it('honors the registration switch without creating an account or queuing email', async () => {
  const rollback = Symbol('roll back test settings');
  await expect(
    db.transaction(async (tx) => {
      const scoped = buildTestApp({
        database: { pool: database.pool, db: Object.assign(tx, { $client: database.pool }) },
      });
      try {
        await tx.execute(
          sql`insert into settings ("group", "key", "value") values ('registration', 'config', '{"open": false}')`,
        );
        const site = await request(scoped.app).get('/api/v1/site').expect(200);
        expect(site.body.data).toMatchObject({ name: 'My Ride Nepal', registrationOpen: false });
        const email = uniqueEmail('closed');
        const response = await request(scoped.app)
          .post('/api/v1/auth/register')
          .send({
            displayName: 'Test Rider',
            email,
            password: PASSWORD,
          })
          .expect(403);
        expect(response.body.error.code).toBe('registration_closed');
        expect(await tx.select({ id: users.id }).from(users).where(eq(users.email, email))).toEqual([]);
        expect(scoped.mails).toEqual([]);
      } finally {
        await scoped.database.pool.end();
      }
      throw rollback;
    }),
  ).rejects.toBe(rollback);
});
