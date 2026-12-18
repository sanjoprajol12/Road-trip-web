import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import type { ApiRegistry } from '../../http/api.js';
import { inboxPreferences as prefs } from './community.table.js';

const choices = z
  .strictObject({ roadFlags: z.boolean(), serviceFlags: z.boolean() })
  .meta({ id: 'InboxPreferences' });
const common = {
  path: '/api/v1/me/inbox-preferences',
  tag: 'Notifications',
  response: { description: 'In-app review outcomes', schema: z.object({ data: choices }) },
};
export function registerInboxPreferences(api: ApiRegistry, ctx: AppContext) {
  const { db } = ctx.database;
  api.route({
    ...common,
    method: 'get',
    access: 'rider',
    summary: 'Read inbox delivery preferences',
    handler: async ({ req, res }) => {
      res.set('Cache-Control', 'private, no-store');
      const [row] = await db
        .select({ roadFlags: prefs.roadFlags, serviceFlags: prefs.serviceFlags })
        .from(prefs)
        .where(eq(prefs.userId, req.auth!.accountId));
      return { data: row ?? { roadFlags: true, serviceFlags: true } };
    },
  });
  api.route({
    ...common,
    method: 'put',
    access: 'rider',
    summary: 'Choose which future flag outcomes reach your inbox',
    body: choices,
    handler: async ({ req, body, res }) => {
      res.set('Cache-Control', 'private, no-store');
      await db
        .insert(prefs)
        .values({ ...body, userId: req.auth!.accountId })
        .onConflictDoUpdate({ target: prefs.userId, set: body });
      return { data: body };
    },
  });
}
