import { randomUUID } from 'node:crypto';
import { media } from '../media/media.table.js';
import { and, eq, inArray } from 'drizzle-orm';
import { settings } from './settings.table.js';
import { z } from 'zod';
import { recordAudit } from '../../common/audit/audit.js';
import type { AppContext } from '../../context.js';
import type { ApiRegistry } from '../../http/api.js';
import { AppError } from '../../common/errors.js';
import { signPreview } from './maintenance.js';
import {
  maintenanceSettings,
  generalSettings,
  readSettings,
  registrationSettings,
  saveSettings,
} from './settings.js';

const generalResponse = z.object({ data: generalSettings }).meta({ id: 'GeneralSettings' });
const registrationResponse = z.object({ data: registrationSettings }).meta({ id: 'RegistrationSettings' });
const publicResponse = z
  .object({
    data: generalSettings.extend({
      frontMedia: z
        .array(z.object({ id: z.uuid(), alt: z.string(), credit: z.string().nullable() }))
        .optional(),
      maintenance: z.boolean(),
      preview: z.boolean(),
      registrationOpen: z.boolean(),
      // Lets the public site explain the local demo honestly (RIDER_EMAIL_VERIFICATION_MODE).
      riderEmailVerification: z.enum(['required', 'local-demo']),
    }),
  })
  .meta({ id: 'SiteSettings' });

export function registerSettings(api: ApiRegistry, ctx: AppContext) {
  const { db } = ctx.database;
  let cached: { value: z.infer<typeof generalSettings>; until: number; revision: string } | undefined;
  async function publicGeneral() {
    const [row] = await db
      .select({ value: settings.value })
      .from(settings)
      .where(and(eq(settings.group, 'cache'), eq(settings.key, 'general')));
    const revision = String(row?.value ?? '');
    if (cached && cached.until > Date.now() && cached.revision === revision) return cached.value;
    const value = await readSettings(db, 'general');
    cached = { value, until: Date.now() + 60_000, revision };
    return value;
  }
  async function invalidate(tx: Parameters<typeof saveSettings>[0], staffId: string) {
    const update = { value: randomUUID(), updatedAt: new Date(), updatedByStaffId: staffId };
    await tx
      .insert(settings)
      .values({ group: 'cache', key: 'general', ...update })
      .onConflictDoUpdate({ target: [settings.group, settings.key], set: update });
  }
  api.route({
    method: 'post',
    path: '/api/v1/admin/settings/cache/clear',
    tag: 'Settings',
    access: 'staff',
    permission: 'system.cache.manage',
    recentPassword: true,
    summary: 'Invalidate cached public settings across API instances',
    response: {
      description: 'Cache cleared',
      schema: z.object({ data: z.object({ cleared: z.literal(true) }) }),
    },
    handler: async ({ req }) => {
      const id = req.auth!.accountId;
      await db.transaction(async (tx) => {
        await invalidate(tx, id);
        await recordAudit(
          tx,
          {
            actor: { type: 'staff', id },
            action: 'settings.cache_cleared',
            subject: { type: 'settings', id: 'general' },
            ip: req.ip,
            requestId: String(req.id),
          },
          ctx.ipSecret,
        );
      });
      return { data: { cleared: true as const } };
    },
  });
  api.route({
    method: 'get',
    path: '/api/v1/site',
    access: 'public',
    tag: 'Settings',
    summary: 'Public general and registration settings',
    response: { description: 'Public site settings', schema: publicResponse },
    handler: async ({ res }) => {
      const [general, registration] = await Promise.all([publicGeneral(), readSettings(db, 'registration')]);
      return {
        data: {
          ...general,
          ...(general.front?.images && Object.keys(general.front.images).length
            ? {
                frontMedia: await db
                  .select({ id: media.id, alt: media.alt, credit: media.credit })
                  .from(media)
                  .where(
                    and(eq(media.approved, true), inArray(media.id, Object.values(general.front.images))),
                  ),
              }
            : {}),
          maintenance: res.locals.maintenance,
          preview: res.locals.preview,
          registrationOpen: registration.open,
          riderEmailVerification: ctx.riderEmailVerification,
        },
      };
    },
  });

  api.route({
    method: 'post',
    path: '/api/v1/admin/settings/maintenance/preview',
    tag: 'Settings',
    access: 'staff',
    permission: 'settings.maintenance.manage',
    recentPassword: true,
    summary: 'Issue a read-only maintenance preview link for ten minutes',
    response: {
      description: 'Temporary link',
      schema: z.object({ data: z.object({ url: z.string() }) }).meta({ id: 'MaintenancePreview' }),
    },
    handler: async ({ req, res }) => {
      const state = await readSettings(db, 'maintenance');
      if (!state.enabled) throw new AppError(409, 'conflict', 'Maintenance mode is off.');
      await recordAudit(
        db,
        {
          actor: { type: 'staff', id: req.auth!.accountId },
          action: 'settings.preview_issued',
          subject: { type: 'settings', id: 'maintenance' },
          ip: req.ip,
          requestId: String(req.id),
        },
        ctx.ipSecret,
      );
      res.set('Cache-Control', 'no-store');
      return { data: { url: ctx.appUrl + '/#preview=' + signPreview(ctx.ipSecret, state.revision) } };
    },
  });
  const groups = [
    {
      group: 'maintenance',
      permission: 'settings.maintenance.manage',
      body: maintenanceSettings,
      response: z.object({ data: maintenanceSettings }).meta({ id: 'MaintenanceSettings' }),
    },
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
        group === 'maintenance'
          ? { data: { enabled: (await readSettings(db, 'maintenance')).enabled } }
          : group === 'general'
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
          if ('front' in value && value.front?.images) {
            const ids = [...new Set(Object.values(value.front.images))];
            if (ids.length) {
              const rows = await tx
                .select({ id: media.id })
                .from(media)
                .where(and(eq(media.approved, true), inArray(media.id, ids)))
                .orderBy(media.id)
                .for('share');
              if (rows.length !== ids.length)
                throw new AppError(
                  409,
                  'image_unavailable',
                  'Select approved images from the media library.',
                );
            }
          }
          await saveSettings(tx, group, value, staffId);
          if (group === 'general') await invalidate(tx, staffId);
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

        return response.parse({ data: value });
      },
    });
  }
}
