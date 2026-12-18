import { segments, services } from '../roads/roads.table.js';
import { and, asc, eq, sql, or } from 'drizzle-orm';
import { z } from 'zod';
import type { ApiRegistry } from '../../http/api.js';
import type { AppContext } from '../../context.js';
import { AppError, NotFoundError } from '../../common/errors.js';
import { recordAudit } from '../../common/audit/audit.js';
import { media } from '../media/media.table.js';
import { destinations as d } from './destinations.table.js';

const text = z.string().trim().min(1).max(120);
const slug = z
  .string()
  .max(100)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const province = z.enum(['Koshi', 'Madhesh', 'Bagmati', 'Gandaki', 'Lumbini', 'Karnali', 'Sudurpashchim']);
const fact = z.strictObject({
  kind: z.enum(['permit', 'season', 'expense', 'access']),
  detail: z.string().trim().min(1).max(800),
  source: z.string().trim().min(3).max(400),
  confirmed: z.iso
    .date()
    .refine((v) => v <= new Date().toISOString().slice(0, 10))
    .nullable(),
});
const form = z.strictObject({
  name: text,
  slug,
  province,
  district: text,
  locality: text,
  description: z.string().trim().min(10).max(3000),
  latitude: z.number().min(26.3).max(30.5),
  longitude: z.number().min(80).max(88.3),
  imageId: z.uuid().nullable(),
  facts: z.array(fact).max(20),
  published: z.boolean(),
});
const item = z
  .object({ ...form.shape, id: z.uuid(), alt: z.string().nullable(), credit: z.string().nullable() })
  .meta({ id: 'Destination' });
const params = z.object({ id: z.uuid() });
const query = z.object({
  q: z.string().trim().max(100).optional(),
  province: province.optional(),
  offset: z.coerce.number().int().min(0).default(0),
});
const publicPath = '/api/v1/destinations',
  path = '/api/v1/admin/destinations',
  tag = 'Destinations';
const staff = { access: 'staff', permission: 'content.destinations.manage', tag } as const;
const ok = { description: 'Saved', schema: z.object({ data: z.object({ id: z.uuid() }) }) };
export function registerDestinations(api: ApiRegistry, ctx: AppContext) {
  const { db } = ctx.database;
  const rows = () =>
    db
      .select({ destination: d, alt: media.alt, credit: media.credit })
      .from(d)
      .leftJoin(media, eq(media.id, d.imageId));
  for (const admin of [true, false]) {
    api.route({
      method: 'get',
      ...(admin ? staff : { tag, access: 'public' as const }),
      path: admin ? path : publicPath,
      summary: admin ? 'Manage destinations' : 'Search published destinations',
      query,
      response: { description: 'Destinations', schema: z.object({ data: z.array(item) }) },
      handler: async ({ query }) => {
        const list = await rows()
          .where(
            and(
              admin ? undefined : eq(d.published, true),
              query.province ? eq(d.province, query.province) : undefined,
              query.q ? sql`strpos(lower(${d.name}),lower(${query.q}))>0` : undefined,
            ),
          )
          .orderBy(asc(d.name), asc(d.id))
          .offset(query.offset)
          .limit(20);
        return {
          data: list.map(({ destination, alt, credit }) => item.parse({ ...destination, alt, credit })),
        };
      },
    });
  }
  api.route({
    access: 'public',
    tag,
    method: 'get',
    path: publicPath + '/:slug',
    summary: 'Read published destination and facts',
    params: z.object({ slug }),
    response: { description: 'Destination', schema: z.object({ data: item }) },
    handler: async ({ params }) => {
      const [row] = await rows().where(and(eq(d.slug, params.slug), eq(d.published, true)));
      if (!row) throw new NotFoundError();
      return { data: item.parse({ ...row.destination, alt: row.alt, credit: row.credit }) };
    },
  });
  async function save(value: z.infer<typeof form>, staffId: string, id?: string) {
    try {
      return await db.transaction(async (tx) => {
        if (value.imageId) {
          const [image] = await tx
            .select()
            .from(media)
            .where(and(eq(media.id, value.imageId), eq(media.approved, true)))
            .for('share');
          if (!image) throw new AppError(409, 'image_unavailable', 'Choose an approved image.');
        }
        const [row] = id
          ? await tx
              .update(d)
              .set({ ...value, updatedAt: new Date() })
              .where(eq(d.id, id))
              .returning({ id: d.id })
          : await tx.insert(d).values(value).returning({ id: d.id });
        if (!row) throw new NotFoundError();
        await recordAudit(
          tx,
          {
            actor: { type: 'staff', id: staffId },
            action: id ? 'destination.updated' : 'destination.created',
            subject: { type: 'destination', id: row.id },
            data: { published: value.published },
          },
          ctx.ipSecret,
        );
        return { data: row };
      });
    } catch (e) {
      if (e instanceof Error && (e.cause as { code?: string })?.code === '23505')
        throw new AppError(409, 'conflict', 'That destination URL is already used.');
      throw e;
    }
  }
  api.route({
    ...staff,
    method: 'post',
    path,
    summary: 'Create destination',
    body: form,
    response: ok,
    handler: ({ body, req }) => save(body, req.auth!.accountId),
  });
  api.route({
    ...staff,
    method: 'put',
    path: path + '/:id',
    params,
    summary: 'Edit or publish destination',
    body: form,
    response: ok,
    handler: ({ body, req, params }) => save(body, req.auth!.accountId, params.id),
  });
  api.route({
    ...staff,
    method: 'delete',
    path: path + '/:id',
    params,
    summary: 'Remove unpublished destination',
    recentPassword: true,
    response: ok,
    handler: async ({ req, params: { id } }) => {
      await db.transaction(async (tx) => {
        await tx.select({ id: d.id }).from(d).where(eq(d.id, id)).for('update');
        const [route] = await tx
          .select({ id: segments.id })
          .from(segments)
          .where(or(eq(segments.origin, id), eq(segments.end, id)))
          .limit(1);
        const [service] = await tx
          .select({ id: services.id })
          .from(services)
          .where(eq(services.destinationId, id))
          .limit(1);
        if (route || service) throw new AppError(409, 'conflict', 'Destination still in use.');
        const [row] = await tx
          .delete(d)
          .where(and(eq(d.id, id), eq(d.published, false)))
          .returning();
        if (!row) throw new AppError(409, 'conflict', 'Unpublish the destination first.');
        await recordAudit(
          tx,
          {
            actor: { type: 'staff', id: req.auth!.accountId },
            action: 'destination.deleted',
            subject: { type: 'destination', id },
          },
          ctx.ipSecret,
        );
      });
      return { data: { id } };
    },
  });
}
