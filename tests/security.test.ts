import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { buildTestApp } from './helpers.js';

describe('origin check (CSRF layer 1)', () => {
  const { app, database } = buildTestApp();
  afterAll(() => database.pool.end());

  it('refuses a state-changing request from a foreign origin', async () => {
    const res = await request(app).post('/api/v1/anything').set('Origin', 'https://evil.example').expect(403);
    expect(res.body.error.code).toBe('csrf_failed');
  });

  it('lets our own web apps and origin-less requests through to routing', async () => {
    await request(app).post('/api/v1/anything').set('Origin', 'http://localhost:5273').expect(404);
    await request(app).post('/api/v1/anything').set('Origin', 'http://localhost:5274').expect(404);
    await request(app).post('/api/v1/anything').expect(404);
  });

  it('never blocks safe methods', async () => {
    await request(app).get('/api/v1/health/live').set('Origin', 'https://evil.example').expect(200);
  });
});

describe('rate limiting', () => {
  const { app, database } = buildTestApp({ rateLimitPerMinute: 3 });
  afterAll(() => database.pool.end());

  it('answers 429 in the API error format with retry information after the limit', async () => {
    for (let i = 0; i < 3; i++) await request(app).get('/api/v1/health/live').expect(200);
    const res = await request(app).get('/api/v1/health/live').expect(429);
    expect(res.body.error).toMatchObject({ code: 'rate_limited' });
    expect(res.headers['ratelimit-policy'] ?? res.headers['ratelimit']).toBeDefined();
  });

  it('does not limit the host health probes outside /api', async () => {
    for (let i = 0; i < 5; i++) await request(app).get('/health/live').expect(200);
  });
});
