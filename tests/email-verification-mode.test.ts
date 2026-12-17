import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { loadEnv } from '../src/config/env.js';
import { riderTokens, users } from '../src/modules/auth/auth.tables.js';
import { PASSWORD, browser, uniqueEmail } from './auth-helpers.js';
import { buildTestApp } from './helpers.js';

// RIDER_EMAIL_VERIFICATION_MODE (owner request 2026-12-07, CLAUDE_MASTER_PROMPT §4): a local college demo
// while SMTP is unavailable. Two apps share the test database: the default (`required`) and `local-demo`.
const required = buildTestApp();
const demo = buildTestApp({ riderEmailVerification: 'local-demo' });
const { db } = required.database;
afterAll(() => Promise.all([required.database.pool.end(), demo.database.pool.end()]));

beforeAll(() => {
  for (const { app } of [required, demo])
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

async function registerOn(target: typeof demo, email = uniqueEmail('demo')) {
  const res = await request(target.app)
    .post('/api/v1/auth/register')
    .send({ displayName: 'Demo Rider', email, password: PASSWORD });
  return { res, email };
}
async function signInOn(target: typeof demo, email: string) {
  const b = browser(target.app);
  b.keep(await b.agent.post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(200));
  return b;
}

describe('environment rules for local-demo', () => {
  const valid = {
    DATABASE_URL: 'postgres://u:p@localhost:5442/db',
    APP_URL: 'http://localhost:5273',
    ADMIN_URL: 'http://localhost:5274',
    IP_HMAC_SECRET: 'x'.repeat(32),
    MFA_ENCRYPTION_KEY: 'a'.repeat(64),
    SMTP_HOST: 'localhost',
    SMTP_PORT: '1035',
    MAIL_FROM: 'test@example.test',
  };

  it('defaults to required', () => {
    expect(loadEnv(valid).RIDER_EMAIL_VERIFICATION_MODE).toBe('required');
  });

  it('allows local-demo in development and test on localhost', () => {
    for (const NODE_ENV of ['development', 'test'])
      expect(
        loadEnv({ ...valid, NODE_ENV, RIDER_EMAIL_VERIFICATION_MODE: 'local-demo' })
          .RIDER_EMAIL_VERIFICATION_MODE,
      ).toBe('local-demo');
  });

  it('refuses to start local-demo in production, even on localhost', () => {
    expect(() =>
      loadEnv({ ...valid, NODE_ENV: 'production', RIDER_EMAIL_VERIFICATION_MODE: 'local-demo' }),
    ).toThrow(/RIDER_EMAIL_VERIFICATION_MODE/);
  });

  it('refuses local-demo on a web app URL that is not this machine', () => {
    expect(() =>
      loadEnv({
        ...valid,
        APP_URL: 'https://demo.example.test',
        RIDER_EMAIL_VERIFICATION_MODE: 'local-demo',
      }),
    ).toThrow(/RIDER_EMAIL_VERIFICATION_MODE/);
    expect(() =>
      loadEnv({
        ...valid,
        ADMIN_URL: 'http://192.168.1.20:5274',
        RIDER_EMAIL_VERIFICATION_MODE: 'local-demo',
      }),
    ).toThrow(/RIDER_EMAIL_VERIFICATION_MODE/);
  });

  it('rejects an unknown mode', () => {
    expect(() => loadEnv({ ...valid, RIDER_EMAIL_VERIFICATION_MODE: 'off' })).toThrow(
      /RIDER_EMAIL_VERIFICATION_MODE/,
    );
  });
});

describe('required mode (default) is unchanged', () => {
  it('asks to check email, sends the link, and blocks writes until confirmed', async () => {
    const { res, email } = await registerOn(required);
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ data: { status: 'check_email' } });
    expect(required.mails.some((m) => m.to === email && m.text.includes('/verify-email#token='))).toBe(true);
    const b = await signInOn(required, email);
    const blocked = await b.post('/api/v1/test-only/write').expect(403);
    expect(blocked.body.error.code).toBe('email_unconfirmed');
    const site = await request(required.app).get('/api/v1/site').expect(200);
    expect(site.body.data.riderEmailVerification).toBe('required');
  });
});

describe('local-demo mode', () => {
  it('lets a new rider sign in and write without a confirmation email, never marking the email verified', async () => {
    const { res, email } = await registerOn(demo);
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ data: { status: 'sign_in_now' } });
    expect(demo.mails.filter((m) => m.to === email)).toHaveLength(0);

    const [u] = await db.select().from(users).where(eq(users.email, email));
    expect(await db.select().from(riderTokens).where(eq(riderTokens.userId, u!.id))).toHaveLength(0);

    const b = await signInOn(demo, email);
    await b.post('/api/v1/test-only/write').expect(200);
    await b.patch('/api/v1/me/profile', { bio: 'Demo rider' }).expect(200);
    const session = await b.get('/api/v1/auth/session').expect(200);
    expect(session.body.data.rider.emailVerified).toBe(false);
    const [after] = await db.select().from(users).where(eq(users.email, email));
    expect(after!.emailVerifiedAt).toBeNull();
  });

  it('gives an existing email the same answer and still sends the "already registered" email', async () => {
    const { email } = await registerOn(demo);
    const again = await registerOn(demo, email);
    expect(again.res.body).toEqual({ data: { status: 'sign_in_now' } });
    expect(demo.mails.filter((m) => m.to === email).map((m) => m.subject)).toEqual([
      'Someone tried to register with your email address',
    ]);
  });

  it('a demo account opened in required mode is blocked again (no lasting privilege)', async () => {
    const { email } = await registerOn(demo);
    const b = await signInOn(required, email);
    expect((await b.post('/api/v1/test-only/write').expect(403)).body.error.code).toBe('email_unconfirmed');
  });

  it('keeps CSRF, suspension and ownership rules', async () => {
    const { email } = await registerOn(demo);
    const b = await signInOn(demo, email);
    const noCsrf = await b.agent.patch('/api/v1/me/profile').send({ bio: 'x' }).expect(403);
    expect(noCsrf.body.error.code).toBe('csrf_failed');
    await request(demo.app).patch('/api/v1/me/profile').send({ bio: 'x' }).expect(401);

    await db.update(users).set({ status: 'suspended' }).where(eq(users.email, email));
    const suspended = await b.post('/api/v1/test-only/write').expect(403);
    expect(suspended.body.error.code).toBe('account_suspended');
  });

  it('cannot bypass email-based password reset or confirmation tokens', async () => {
    await request(demo.app)
      .post('/api/v1/auth/password/reset')
      .send({ token: 'not-a-real-token-value', password: 'a brand new passphrase' })
      .expect(400);
    await request(demo.app).post('/api/v1/auth/email/verify').send({ token: 'not-a-real-token' }).expect(400);
    const forgot = await request(demo.app)
      .post('/api/v1/auth/password/forgot')
      .send({ email: uniqueEmail('nobody') })
      .expect(202);
    expect(forgot.body).toEqual({ data: { status: 'check_email' } });
  });

  it('reports the mode on /site so the public app can say so honestly', async () => {
    const site = await request(demo.app).get('/api/v1/site').expect(200);
    expect(site.body.data.riderEmailVerification).toBe('local-demo');
  });
});
