import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../database/client.js';
import type { ApiRegistry } from '../../http/api.js';

const live = z.object({ data: z.object({ status: z.literal('ok') }) }).meta({ id: 'HealthLive' });
const ready = z
  .object({
    data: z.object({ status: z.enum(['ok', 'unavailable']), database: z.enum(['ok', 'unreachable']) }),
  })
  .meta({ id: 'HealthReady' });

// /health/* for the host's probes; /api/v1/health/* so the web apps can reach it through their /api proxy.
export function registerHealth(api: ApiRegistry, { db }: Database) {
  for (const base of ['/health', '/api/v1/health']) {
    api.route({
      method: 'get',
      path: `${base}/live`,
      access: 'system',
      tag: 'System',
      summary: 'The process is running (no database check)',
      response: { description: 'Running', schema: live },
      handler: () => ({ data: { status: 'ok' as const } }),
    });
    api.route({
      method: 'get',
      path: `${base}/ready`,
      access: 'system',
      tag: 'System',
      summary: 'The API can reach its database (503 otherwise)',
      response: { description: 'Ready', schema: ready },
      handler: async ({ req, res }) => {
        try {
          await db.execute(sql`select 1`);
          return { data: { status: 'ok' as const, database: 'ok' as const } };
        } catch (err) {
          req.log.warn({ err }, 'readiness check failed');
          res.status(503).json(ready.parse({ data: { status: 'unavailable', database: 'unreachable' } }));
        }
      },
    });
  }
}
