import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { clearExpiredRateLimits, PostgresRateLimitStore } from '../src/common/rate-limit.js';
import { buildTestApp } from './helpers.js';

const secret = randomUUID();
const first = buildTestApp({ rateLimitSecret: secret, rateLimitPerMinute: 3, authLimits: { login: 1 } });
const second = buildTestApp({ rateLimitSecret: secret, rateLimitPerMinute: 3, authLimits: { login: 1 } });

afterAll(async () => {
  await Promise.all([first.database.pool.end(), second.database.pool.end()]);
});

describe('shared PostgreSQL rate limits', () => {
  it('counts simultaneous requests across two instances of the same app', async () => {
    const send = (app: typeof first.app) =>
      request(app).get('/api/v1/health/ready').set('X-Forwarded-For', '198.51.100.11');
    const responses = await Promise.all([
      send(first.app),
      send(second.app),
      send(first.app),
      send(second.app),
    ]);
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 200, 200, 429]);
  });

  it('shares a per-route counter while keeping another email separate', async () => {
    const signIn = (app: typeof first.app, email: string) =>
      request(app)
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', '198.51.100.12')
        .send({ email, password: 'incorrect test password' });
    await signIn(first.app, 'one@example.test').expect(401);
    await signIn(second.app, 'one@example.test').expect(429);
    await signIn(second.app, 'two@example.test').expect(401);
  });

  it('opens a fresh bucket at the database window boundary', async () => {
    const store = new PostgresRateLimitStore(first.database.db, 'rollover', secret, 200);
    const before = await store.increment('rollover');
    await delay(Math.max(0, before.resetTime.getTime() - Date.now()) + 25);
    const after = await store.increment('rollover');
    expect(after.totalHits).toBe(1);
    expect(after.resetTime.getTime()).toBeGreaterThan(before.resetTime.getTime());
  });

  it('removes expired buckets and preserves live buckets without storing identifying keys', async () => {
    const db = first.database.db;
    const expired = randomUUID();
    const live = randomUUID();
    await db.execute(sql`
      INSERT INTO rate_limit_hits (key, window_start, window_end, hits) VALUES
      (${expired}, statement_timestamp() - interval '1 hour', statement_timestamp() - interval '1 minute', 10),
      (${live}, statement_timestamp(), statement_timestamp() + interval '1 hour', 1)
    `);
    const store = new PostgresRateLimitStore(db, 'pii', secret, 600_000);
    await store.increment('private@example.test:198.51.100.14');
    await clearExpiredRateLimits(db);
    const stored = await db.execute<{ key: string }>(
      sql`SELECT key FROM rate_limit_hits WHERE key IN (${expired}, ${live}) OR key LIKE '%private@example.test%'`,
    );
    expect(stored.rows).toEqual([{ key: live }]);
  });
});
