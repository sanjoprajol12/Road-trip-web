import express, { type Router } from 'express';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { GUEST, type Identity } from '../src/common/authz/identity.js';
import type { Permission } from '../src/common/authz/permissions.js';
import { ApiRegistry } from '../src/http/api.js';
import { errorHandler, notFound } from '../src/middleware/errors.js';
import { buildTestApp } from './helpers.js';

// A test-only app: the X-Test-Identity header stands in for the session middleware (tested in tests/auth-*.test.ts).
function appWith(register: (api: ApiRegistry) => void) {
  const api = new ApiRegistry();
  register(api);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const raw = req.get('x-test-identity');
    req.identity = raw ? (JSON.parse(raw) as Identity) : GUEST;
    next();
  });
  app.use(api.express());
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
const as = (identity: object) => JSON.stringify(identity);
const rider = (over: object = {}) =>
  as({ kind: 'rider', userId: 'r1', emailVerified: true, emailCheckWaived: false, active: true, ...over });
const staff = (permissions: Permission[], isAdmin = false) => ({
  kind: 'staff',
  staffId: 's1',
  isAdmin,
  mfaVerified: true,
  permissions: [],
  // Sets do not survive JSON; rebuilt below.
  _p: permissions,
});

// Rebuild the permission Set after JSON transport.
function appWithStaff(register: (api: ApiRegistry) => void) {
  const api = new ApiRegistry();
  register(api);
  const app = express();
  app.use((req, _res, next) => {
    const raw = req.get('x-test-identity');
    const parsed = raw ? JSON.parse(raw) : null;
    req.identity = parsed ? { ...parsed, permissions: new Set(parsed._p) } : GUEST;
    next();
  });
  app.use(api.express());
  app.use(errorHandler);
  return app;
}

const ok = z.object({ data: z.object({ ok: z.boolean() }) });

describe('route classification is enforced at startup', () => {
  const define = (def: object) => () =>
    new ApiRegistry().route({
      method: 'get',
      path: '/api/v1/x',
      access: 'public',
      summary: 's',
      tag: 't',
      handler: () => undefined,
      ...def,
    } as never);

  it('refuses a staff route outside /api/v1/admin', () => {
    expect(define({ access: 'staff', permission: 'audit.view' })).toThrow(/staff routes live under/);
  });
  it('refuses a staff route without a registry permission', () => {
    expect(define({ access: 'staff', path: '/api/v1/admin/x' })).toThrow(/registry permission/);
    expect(define({ access: 'staff', path: '/api/v1/admin/x', permission: 'made.up' })).toThrow(
      /registry permission/,
    );
  });
  it('refuses rider or public routes under /api/v1/admin', () => {
    expect(define({ access: 'rider', path: '/api/v1/admin/x' })).toThrow(/only staff routes/);
    expect(define({ access: 'public', path: '/api/v1/admin/x' })).toThrow(/only staff routes/);
    expect(define({ access: 'rider', path: '/api/v1/admin/auth/x' })).toThrow(/only staff routes/);
  });
  it('allows public and staff-account routes only under /api/v1/admin/auth/', () => {
    expect(define({ access: 'public', path: '/api/v1/admin/auth/x' })).not.toThrow();
    expect(define({ access: 'staff-account', path: '/api/v1/admin/auth/x' })).not.toThrow();
    expect(define({ access: 'staff-account', path: '/api/v1/admin/x' })).toThrow(/staff-account routes live/);
    expect(define({ access: 'staff-account', path: '/api/v1/me/x' })).toThrow(/staff-account routes live/);
  });
  it('refuses a permission on a non-staff route', () => {
    expect(define({ permission: 'audit.view' })).toThrow(/only staff routes take a permission/);
  });
  it('refuses API routes outside /api/v1 and duplicates', () => {
    expect(define({ path: '/v1/x' })).toThrow(/under \/api\/v1/);
    const api = new ApiRegistry();
    const d = {
      method: 'get',
      path: '/api/v1/x',
      access: 'public',
      summary: 's',
      tag: 't',
      handler: () => undefined,
    };
    api.route(d as never);
    expect(() => api.route(d as never)).toThrow(/declared twice/);
  });
});

describe('guards', () => {
  const app = appWith((api) => {
    api.route({
      method: 'get',
      path: '/api/v1/me',
      access: 'rider',
      summary: 's',
      tag: 't',
      handler: () => ({ data: { ok: true } }),
      response: { description: 'd', schema: ok },
    });
    api.route({
      method: 'post',
      path: '/api/v1/me/thing',
      access: 'rider-write',
      summary: 's',
      tag: 't',
      handler: () => ({ data: { ok: true } }),
      response: { description: 'd', schema: ok },
    });
  });
  const staffApp = appWithStaff((api) => {
    api.route({
      method: 'get',
      path: '/api/v1/admin/audit',
      access: 'staff',
      permission: 'audit.view',
      summary: 's',
      tag: 't',
      handler: () => ({ data: { ok: true } }),
      response: { description: 'd', schema: ok },
    });
  });

  it('rider routes: guest 401, staff 401, rider 200', async () => {
    await request(app).get('/api/v1/me').expect(401);
    await request(app)
      .get('/api/v1/me')
      .set(
        'x-test-identity',
        as({ kind: 'staff', staffId: 's', isAdmin: true, mfaVerified: true, permissions: [] }),
      )
      .expect(401);
    await request(app).get('/api/v1/me').set('x-test-identity', rider()).expect(200);
  });

  it('rider-write routes: unconfirmed email and inactive accounts get 403 with distinct codes', async () => {
    const r1 = await request(app)
      .post('/api/v1/me/thing')
      .set('x-test-identity', rider({ emailVerified: false }))
      .expect(403);
    expect(r1.body.error.code).toBe('email_unconfirmed');
    const r2 = await request(app)
      .post('/api/v1/me/thing')
      .set('x-test-identity', rider({ active: false }))
      .expect(403);
    expect(r2.body.error.code).toBe('account_suspended');
    await request(app).post('/api/v1/me/thing').set('x-test-identity', rider()).expect(200);
  });

  it('rider-write routes: the local demo waiver admits an unconfirmed rider, never a suspended one', async () => {
    await request(app)
      .post('/api/v1/me/thing')
      .set('x-test-identity', rider({ emailVerified: false, emailCheckWaived: true }))
      .expect(200);
    const r = await request(app)
      .post('/api/v1/me/thing')
      .set('x-test-identity', rider({ emailVerified: false, emailCheckWaived: true, active: false }))
      .expect(403);
    expect(r.body.error.code).toBe('account_suspended');
  });

  it('staff routes: guest and rider 401, staff without the permission 403, with it 200, admin 200', async () => {
    await request(staffApp).get('/api/v1/admin/audit').expect(401);
    await request(staffApp).get('/api/v1/admin/audit').set('x-test-identity', rider()).expect(401);
    await request(staffApp)
      .get('/api/v1/admin/audit')
      .set('x-test-identity', JSON.stringify(staff(['users.view'])))
      .expect(403);
    await request(staffApp)
      .get('/api/v1/admin/audit')
      .set('x-test-identity', JSON.stringify(staff(['audit.view'])))
      .expect(200);
    await request(staffApp)
      .get('/api/v1/admin/audit')
      .set('x-test-identity', JSON.stringify(staff([], true)))
      .expect(200);
  });
});

describe('validation and response filtering', () => {
  const app = appWith((api) => {
    api.route({
      method: 'post',
      path: '/api/v1/things/:id',
      access: 'public',
      summary: 's',
      tag: 't',
      params: z.object({ id: z.uuid() }),
      query: z.object({ page: z.coerce.number().int().min(1).default(1) }),
      body: z.object({ name: z.string().min(2) }),
      response: {
        status: 201,
        description: 'd',
        schema: z.object({ data: z.object({ id: z.string(), name: z.string() }) }),
      },
      // The handler returns a field the schema does not list; it must not reach the client.
      handler: ({ params, query, body }) => ({
        data: { id: params.id, name: `${body.name}:${query.page}`, secret: 'x' },
      }),
    });
  });
  const id = '0193a1b2-0000-7000-8000-000000000001';

  it('validates params, query and body and reports every field', async () => {
    const res = await request(app).post('/api/v1/things/not-a-uuid').send({ name: 'a' }).expect(400);
    expect(res.body.error.code).toBe('validation_failed');
    expect(Object.keys(res.body.error.fields)).toEqual(['params.id']);
    const res2 = await request(app).post(`/api/v1/things/${id}?page=0`).send({ name: 'a' }).expect(400);
    expect(Object.keys(res2.body.error.fields).sort()).toEqual(['query.page']);
    const res3 = await request(app).post(`/api/v1/things/${id}`).send({ name: 'a' }).expect(400);
    expect(Object.keys(res3.body.error.fields)).toEqual(['name']);
  });

  it('rejects unknown query parameters', async () => {
    const res = await request(app).post(`/api/v1/things/${id}?pgae=2`).send({ name: 'ok' }).expect(400);
    expect(res.body.error.fields).toHaveProperty(['query']);
  });

  it('applies defaults, uses the declared status and strips fields the response schema does not list', async () => {
    const res = await request(app).post(`/api/v1/things/${id}`).send({ name: 'ok', extra: 1 }).expect(201);
    expect(res.body).toEqual({ data: { id, name: 'ok:1' } });
  });
});

describe('the real application', () => {
  const { app, database } = buildTestApp();
  afterAll(() => database.pool.end());

  // Walks Express's router tree and lists every route it would answer.
  function expressRoutes(stack: Router['stack'], out: string[] = []): string[] {
    for (const layer of stack) {
      if (layer.route) {
        const methods = (layer.route as unknown as { methods: Record<string, boolean> }).methods;
        for (const m of Object.keys(methods)) out.push(`${m} ${layer.route.path}`);
      } else if ((layer.handle as unknown as { stack?: Router['stack'] }).stack) {
        expressRoutes((layer.handle as unknown as { stack: Router['stack'] }).stack, out);
      }
    }
    return out;
  }

  it('has no Express route outside the registry (the only exception is the dev OpenAPI document)', () => {
    const registered = app.api.routes.map((r) => `${r.method} ${r.path}`);
    const actual = expressRoutes((app as unknown as { router: Router }).router.stack);
    expect(actual.filter((r) => r !== 'get /api/docs/openapi.json').sort()).toEqual(registered.sort());
  });

  it('classifies every registered route', () => {
    for (const r of app.api.routes)
      expect(['system', 'public', 'rider', 'rider-write', 'staff-account', 'staff']).toContain(r.access);
  });

  it('keeps every unauthenticated or permission-free /admin route inside /admin/auth/', () => {
    for (const r of app.api.routes.filter((r) => r.path.startsWith('/api/v1/admin/') && r.access !== 'staff'))
      expect(r.path).toMatch(/^\/api\/v1\/admin\/auth\//);
  });
});
