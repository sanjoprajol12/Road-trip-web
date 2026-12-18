import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import type { ApiRegistry } from '../../http/api.js';
import { ridePreferences as saved } from '../community/community.table.js';
import { preferences } from './matches.js';

export function registerPreferences(api: ApiRegistry, ctx: AppContext) {
  const { db } = ctx.database;
  const shared = {
    path: '/api/v1/me/route-preferences',
    tag: 'Routes',
    response: {
      description: 'Personal preferences',
      schema: z.object({ data: preferences.nullable() }).meta({ id: 'SavedRoutePreferences' }),
    },
  };
  api.route({
    ...shared,
    method: 'get',
    access: 'rider',
    summary: 'Read your saved route preferences',
    handler: async ({ req, res }) => {
      res.set('Cache-Control', 'private, no-store');
      const [row] = await db.select().from(saved).where(eq(saved.userId, req.auth!.accountId));
      return { data: row ? preferences.parse(row.preferences) : null };
    },
  });
  api.route({
    ...shared,
    method: 'put',
    access: 'rider-write',
    body: preferences,
    summary: 'Save your route preferences',
    handler: async ({ req, res, body }) => {
      res.set('Cache-Control', 'private, no-store');
      await db
        .insert(saved)
        .values({ userId: req.auth!.accountId, preferences: body })
        .onConflictDoUpdate({ target: saved.userId, set: { preferences: body } });
      return { data: body };
    },
  });
  api.route({
    ...shared,
    method: 'delete',
    access: 'rider-write',
    summary: 'Forget your route preferences',
    handler: async ({ req }) => {
      await db.delete(saved).where(eq(saved.userId, req.auth!.accountId));
      return { data: null };
    },
  });
}
