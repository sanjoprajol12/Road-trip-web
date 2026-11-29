import { pino } from 'pino';
import type { MailMessage } from '../src/common/mail.js';
import { createApp, type AppOptions } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createDatabase } from '../src/database/client.js';

export const silent = pino({ level: 'silent' });

export function testEnv() {
  const env = loadEnv();
  if (!/\/myridenepal_test(\?|$)/.test(env.DATABASE_URL))
    throw new Error('Tests only run against the myridenepal_test database');
  return env;
}

export function buildTestApp(overrides: Partial<AppOptions> & { databaseUrl?: string } = {}) {
  const env = testEnv();
  const database = createDatabase(overrides.databaseUrl ?? env.DATABASE_URL);
  // Emails are captured instead of queued, so tests can read the links in them.
  const mails: MailMessage[] = [];
  const app = createApp({
    database,
    logger: silent,
    allowedOrigins: [env.APP_URL, env.ADMIN_URL],
    rateLimitPerMinute: 1000,
    exposeDocs: true,
    appUrl: env.APP_URL,
    adminUrl: env.ADMIN_URL,
    ipHmacSecret: env.IP_HMAC_SECRET,
    mfaEncryptionKey: env.MFA_ENCRYPTION_KEY,
    sendMail: async (m) => {
      mails.push(m);
    },
    authLimits: { login: 1000, register: 1000, recovery: 1000, secondFactor: 1000 },
    ...overrides,
  });
  return { app, database, env, mails };
}
