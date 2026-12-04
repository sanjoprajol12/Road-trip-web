import { z } from 'zod';
import { recordAudit } from '../../common/audit/audit.js';
import type { AppContext } from '../../context.js';
import type { ApiRegistry } from '../../http/api.js';
import { generalSettings, readSettings, registrationSettings, saveSettings } from './settings.js';

const generalResponse = z.object({ data: generalSettings }).meta({ id: 'GeneralSettings' });
const registrationResponse = z.object({ data: registrationSettings }).meta({ id: 'RegistrationSettings' });
const publicResponse = z
  .object({
    data: generalSettings.extend({ registrationOpen: z.boolean() }),
  })
  .meta({ id: 'SiteSettings' });

export function registerSettings(api: ApiRegistry, ctx: AppContext) {
  const { db } = ctx.database;
  let cached: { value: z.infer<typeof generalSettings>; until: number } | undefined;
  let generation = 0;

  function invalidate() {
    generation += 1;
    cached = undefined;
  }

  async function publicGeneral() {
    if (cached && cached.until > Date.now()) return cached.value;
    const readGeneration = generation;
    const value = await readSettings(db, 'general');
    if (readGeneration === generation) cached = { value, until: Date.now() + 60_000 };
    return value;
  }

  api.route({
    method: 'get',
    path: '/api/v1/site',
    access: 'public',
    tag: 'Settings',
    summary: 'Public general and registration settings',
    response: { description: 'Public site settings', schema: publicResponse },
    handler: async () => {
      const [general, registration] = await Promise.all([publicGeneral(), readSettings(db, 'registration')]);
      return { data: { ...general, registrationOpen: registration.open } };
    },
  });

  const groups = [
    {
      group: 'general',
      permission: 'settings.general.manage',
      body: generalSettings,
      response: generalResponse,
    },
    {
      group: 'registration',
      permission: 'settings.registration.manage',
      body: registrationSettings,
      response: registrationResponse,
    },
  ] as const;
  for (const { group, permission, body, response } of groups) {
    const path = `/api/v1/admin/settings/${group}`;
    api.route({
      method: 'get',
      path,
      access: 'staff',
      permission,
      tag: 'Settings',
      summary: `Read ${group} settings`,
      response: { description: 'Current settings', schema: response },
      handler: async () =>
        group === 'general'
          ? { data: await readSettings(db, 'general') }
          : { data: await readSettings(db, 'registration') },
    });
    api.route({
      method: 'put',
      path,
      access: 'staff',
      permission,
      recentPassword: true,
      tag: 'Settings',
      summary: `Update ${group} settings`,
      body,
      response: { description: 'Saved settings', schema: response },
      handler: async ({ body: value, req }) => {
        const staffId = req.auth!.accountId;
        await db.transaction(async (tx) => {
          await saveSettings(tx, group, value, staffId);
          await recordAudit(
            tx,
            {
              actor: { type: 'staff', id: staffId },
              action: 'settings.updated',
              subject: { type: 'settings', id: group },
              data: { group, fields: Object.keys(value) },
              ip: req.ip,
              requestId: String(req.id),
            },
            ctx.ipSecret,
          );
        });
        if (group === 'general') invalidate();
        return 'open' in value ? { data: value } : { data: value };
      },
    });
  }
}
