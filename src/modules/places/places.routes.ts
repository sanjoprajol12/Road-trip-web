import { and, eq, asc, desc, sql } from 'drizzle-orm';
import { z } from 'zod';
import { AppError, NotFoundError } from '../../common/errors.js';
import { requireIndependentReviewer } from '../../common/authz/review.js';
import { recordAudit } from '../../common/audit/audit.js';
import type { ApiRegistry } from '../../http/api.js';
import type { AppContext } from '../../context.js';
import { roadStore, slug } from '../roads/roads.js';
import { services } from '../roads/roads.table.js';
import { destinations } from '../destinations/destinations.table.js';
import { places, saved } from './places.table.js';

const category = z.enum(['viewpoint', 'heritage', 'nature', 'food', 'rest', 'other']);
const form = z.strictObject({
  name: z.string().trim().min(2).max(120),
  category,
  description: z.string().trim().min(10).max(1200),
  latitude: z.number().min(26.3).max(30.5),
  longitude: z.number().min(80).max(88.3),
  source: z.string().trim().min(3).max(300),
  confirmed: z.iso.date().refine((v) => v <= new Date().toISOString().slice(0, 10)),
});
const item = z.object({ ...form.shape, id: z.uuid(), km: z.number().nullable() }).meta({ id: 'Place' });
const params = z.object({ id: z.uuid() });
const tag = 'Places',
  path = '/api/v1/places',
  queue = '/api/v1/admin/places',
  bookmarks = '/api/v1/me/saved';
const ok = { description: 'Saved', schema: z.object({ data: params }) };
const offset = z.coerce.number().int().min(0).default(0);
const kind = z.enum(['place', 'service']);
const savedItem = z.object({ id: z.uuid(), name: z.string(), kind }).meta({ id: 'SavedItem' });
type Point = [number, number];
// Local equirectangular projection for short offsets from recorded segments in Nepal.
// Gaps between tracks are never treated as travelled roads.
export function nearestKm(lng: number, lat: number, lines: Point[][]) {
  const scale = 111.195 * Math.cos((lat * Math.PI) / 180);
  let best = Infinity;
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1]!,
        b = line[i]!;
      const x = (a[0] - lng) * scale,
        y = (a[1] - lat) * 111.195;
      const dx = (b[0] - a[0]) * scale,
        dy = (b[1] - a[1]) * 111.195;
      const t = Math.max(0, Math.min(1, -(x * dx + y * dy) / (dx * dx + dy * dy || 1)));
      best = Math.min(best, Math.hypot(x + t * dx, y + t * dy));
    }
  }
  return best;
}
export function registerPlaces(api: ApiRegistry, ctx: AppContext) {
  const { db } = ctx.database;
  const store = roadStore(ctx);
  api.route({
    access: 'public',
    method: 'get',
    path,
    tag,
    summary: 'Search places or measure straight-line separation from a recorded track',
    query: z.object({
      offset,
      category: category.optional(),
      route: slug.optional(),
      radius: z.coerce.number().positive().max(30).default(5),
      q: z.string().trim().max(100).optional(),
    }),
    response: {
      description: 'Published places',
      schema: z.object({ data: z.array(item), recorded: z.boolean() }),
    },
    handler: async ({ query: q }) => {
      const road = q.route ? await store.read(false, q.route) : null;
      const lines = road?.segments.map((s) => s.track).filter((l) => l.length > 1) ?? [];
      if (road && !lines.length) return { data: [], recorded: false };
      const base = db
        .select()
        .from(places)
        .where(
          and(
            eq(places.status, 'published'),
            q.category ? eq(places.category, q.category) : undefined,
            q.q ? sql`strpos(lower(${places.name}),lower(${q.q}))>0` : undefined,
          ),
        )
        .orderBy(places.name, places.id);
      if (!road)
        return {
          data: (await base.offset(q.offset).limit(25)).map((row) => item.parse({ ...row, km: null })),
          recorded: false,
        };
      const rows = await base.limit(2001);
      if (rows.length > 2000) throw new AppError(400, 'validation_failed', 'Narrow your search.');
      const data = rows
        .map((p) => ({ ...p, km: nearestKm(p.longitude, p.latitude, lines) }))
        .filter((p) => p.km <= q.radius)
        .sort((a, b) => a.km - b.km)
        .slice(q.offset, q.offset + 25)
        .map((p) => item.parse({ ...p, km: +p.km.toFixed(2) }));
      return { data, recorded: true };
    },
  });
  api.route({
    access: 'public',
    method: 'get',
    path: path + '/:id',
    tag,
    params,
    summary: 'Read a published place',
    response: { description: 'Place', schema: z.object({ data: item }) },
    handler: async ({ params }) => {
      const [row] = await db
        .select()
        .from(places)
        .where(and(eq(places.id, params.id), eq(places.status, 'published')));
      if (!row) throw new NotFoundError();
      return { data: item.parse({ ...row, km: null }) };
    },
  });
  api.route({
    access: 'rider-write',
    method: 'post',
    path: '/api/v1/me/place-suggestions',
    tag,
    summary: 'Suggest a place for review',
    body: form,
    response: ok,
    handler: async ({ req, body }) => {
      const [row] = await db
        .insert(places)
        .values({ ...body, authorId: req.auth!.accountId })
        .returning({ id: places.id });
      return { data: row! };
    },
  });
  api.route({
    access: 'staff',
    permission: 'places.review',
    method: 'get',
    path: queue,
    tag,
    query: z.object({ offset }),
    summary: 'Read pending suggestions',
    response: { description: 'Queue', schema: z.object({ data: z.array(item) }) },
    handler: async ({ query }) => ({
      data: (
        await db
          .select()
          .from(places)
          .where(eq(places.status, 'pending'))
          .orderBy(asc(places.createdAt), places.id)
          .offset(query.offset)
          .limit(25)
      ).map((p) => item.parse({ ...p, km: null })),
    }),
  });
  for (const action of ['publish', 'reject'] as const) {
    api.route({
      access: 'staff',
      permission: action === 'publish' ? 'places.publish' : 'places.review',
      method: 'post',
      path: queue + '/:id/' + action,
      tag,
      params,
      summary: action === 'publish' ? 'Publish place' : 'Reject suggestion',
      response: ok,
      handler: async ({ req, params }) =>
        db.transaction(async (tx) => {
          const [row] = await tx
            .select()
            .from(places)
            .where(and(eq(places.id, params.id), eq(places.status, 'pending')))
            .for('update');
          if (!row) throw new NotFoundError();
          const id = req.auth!.accountId;
          if (row.authorId) await requireIndependentReviewer(tx, id, row.authorId);
          await tx
            .update(places)
            .set({ status: action === 'publish' ? 'published' : 'rejected' })
            .where(eq(places.id, row.id));
          await recordAudit(
            tx,
            {
              actor: { type: 'staff', id },
              action: 'place.' + action,
              subject: { type: 'place', id: row.id },
            },
            ctx.ipSecret,
          );
          return { data: params };
        }),
    });
  }
  api.route({
    access: 'rider',
    method: 'get',
    path: bookmarks,
    tag,
    summary: 'Your available saved places and services',
    response: { description: 'Saved items', schema: z.object({ data: z.array(savedItem) }) },
    handler: async ({ req }) => {
      const result = await db
        .select({
          id: saved.itemId,
          kind: saved.kind,
          place: places.name,
          service: services.name,
          visible: destinations.published,
        })
        .from(saved)
        .leftJoin(
          places,
          and(eq(saved.itemId, places.id), eq(places.status, 'published'), eq(saved.kind, 'place')),
        )
        .leftJoin(services, and(eq(saved.itemId, services.id), eq(saved.kind, 'service')))
        .leftJoin(destinations, eq(services.destinationId, destinations.id))
        .where(eq(saved.userId, req.auth!.accountId))
        .orderBy(desc(saved.createdAt));
      return {
        data: result.flatMap((p) =>
          p.place || (p.visible && p.service) ? [savedItem.parse({ ...p, name: p.place ?? p.service })] : [],
        ),
      };
    },
  });
  for (const method of ['put', 'delete'] as const) {
    api.route({
      access: 'rider-write',
      method,
      path: bookmarks + '/:kind/:id',
      params: params.extend({ kind }),
      tag,
      summary: method === 'put' ? 'Save item' : 'Unsave item',
      response: ok,
      handler: async ({ req, params: { id, kind } }) => {
        const userId = req.auth!.accountId;
        if (method === 'put') {
          const [row] =
            kind === 'place'
              ? await db
                  .select()
                  .from(places)
                  .where(and(eq(places.id, id), eq(places.status, 'published')))
              : await db
                  .select()
                  .from(services)
                  .innerJoin(destinations, eq(services.destinationId, destinations.id))
                  .where(and(eq(services.id, id), eq(destinations.published, true)));
          if (!row) throw new NotFoundError();
          await db.insert(saved).values({ kind, itemId: id, userId }).onConflictDoNothing();
        } else
          await db
            .delete(saved)
            .where(and(eq(saved.userId, userId), eq(saved.kind, kind), eq(saved.itemId, id)));
        return { data: { id } };
      },
    });
  }
}
