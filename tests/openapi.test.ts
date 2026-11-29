import { readFileSync } from 'node:fs';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { buildOpenApi } from '../src/modules/docs/openapi.js';
import { buildTestApp } from './helpers.js';

const { app, database } = buildTestApp();
afterAll(() => database.pool.end());

describe('OpenAPI document (TD-12)', () => {
  it('is served in development and lists the API routes with their schemas', async () => {
    const res = await request(app).get('/api/docs/openapi.json').expect(200);
    expect(res.body.openapi).toBe('3.1.0');
    expect(
      res.body.paths['/api/v1/health/ready'].get.responses['200'].content['application/json'].schema,
    ).toEqual({
      $ref: '#/components/schemas/HealthReady',
    });
    // Host probes outside /api are not part of the public contract.
    expect(res.body.paths['/health/ready']).toBeUndefined();
  });

  it('is not served when docs are switched off (production)', async () => {
    const prod = buildTestApp({ exposeDocs: false });
    await request(prod.app).get('/api/docs/openapi.json').expect(404);
    await prod.database.pool.end();
  });

  it('matches the committed openapi.json (run `npm run openapi` after changing routes)', () => {
    const committed = JSON.parse(readFileSync('openapi.json', 'utf8'));
    expect(buildOpenApi(app.api)).toEqual(committed);
  });
});
