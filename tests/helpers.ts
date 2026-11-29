import { pino } from 'pino';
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
  const app = createApp({
    database,
    logger: silent,
    allowedOrigins: [env.APP_URL, env.ADMIN_URL],
    rateLimitPerMinute: 1000,
    exposeDocs: true,
    ...overrides,
  });
  return { app, database, env };
}
