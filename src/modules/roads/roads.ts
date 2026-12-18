import { visibleJourney } from '../community/journey.js';
import { and, or, eq, inArray, asc, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { AppError, NotFoundError } from '../../common/errors.js';
import { recordAudit } from '../../common/audit/audit.js';
import type { AppContext } from '../../context.js';
import { destinations as d } from '../destinations/destinations.table.js';
import { reports } from '../community/community.table.js';
import { roads as r, segments as g, services } from './roads.table.js';
const name = z.string().trim().min(1).max(120);
const lat = z.number().min(26.3).max(30.5),
  lng = z.number().min(80).max(88.3);
export const slug = z
  .string()
  .max(100)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const interest = z.enum(['nature', 'heritage', 'viewpoints', 'food', 'adventure']);
export const seasonTag = z.enum(['spring', 'summer', 'autumn', 'winter']);
const difficulty = z.enum(['easy', 'moderate', 'demanding']);
const coords = z.tuple([lng, lat]);
const leg = z.strictObject({
  id: z.uuid().optional(),
  origin: z.uuid(),
  end: z.uuid(),
  km: z.number().positive().max(3000).nullable(),
  minutes: z.number().int().positive().max(4320).nullable(),
  surface: name.nullable(),
  track: z.array(coords).max(2000),
});
export const routeForm = z
  .strictObject({
    slug,
    name,
    difficulty,
    interests: z.array(interest).max(5).optional(),
    seasons: z.array(seasonTag).max(4).optional(),
    restricted: z.boolean().optional(),
    season: z.string().trim().max(500).nullable(),
    published: z.boolean(),
    version: z.number().int().positive().optional(),
    segments: z.array(leg).min(1).max(40),
  })
  .refine(
    (v) =>
      v.segments.every(
        (s, i) =>
          s.origin !== s.end &&
          (!i || v.segments[i - 1]?.end === s.origin) &&
          (s.track.length >= 2 || (!s.track.length && s.km !== null)),
      ) && v.segments.reduce((n, s) => n + s.track.length, 0) <= 2500,
  );
export const serviceForm = z.strictObject({
  destinationId: z.uuid(),
  name,
  kind: z.enum(['fuel', 'food', 'accommodation', 'rest', 'repair', 'medical', 'atm', 'connectivity']),
  latitude: lat,
  longitude: lng,
  source: z.string().trim().min(3).max(400),
  confirmed: z.iso.date().refine((v) => v <= new Date().toISOString().slice(0, 10)),
});
export const service = z.object({ ...serviceForm.shape, id: z.uuid() }).meta({ id: 'ServicePoint' });
const location = z.object({ id: z.uuid(), name, slug, latitude: lat, longitude: lng, province: name });
export const summary = z
  .object({
    id: z.uuid(),
    slug,
    name,
    difficulty,
    interests: z.array(interest).default([]),
    seasons: z.array(seasonTag).default([]),
    restricted: z.boolean().default(false),
    season: z.string().nullable(),
    published: z.boolean(),
    version: z.number(),
    km: z.number(),
    minutes: z.number().nullable(),
  })
  .meta({ id: 'RoadSummary' });
export const detail = summary
  .extend({
    segments: z.array(
      z.object({
        ...leg.shape,
        id: z.uuid(),
        km: z.number(),
        from: location,
        to: location,
        cumulative: z.number(),
      }),
    ),
    services: z.array(service),
  })
  .meta({ id: 'RoadDetail' });
export const filters = z.object({
  q: z.string().trim().max(120).optional(),
  destination: z.uuid().optional(),
  difficulty: difficulty.optional(),
  province: name.optional(),
  maxKm: z.coerce.number().positive().optional(),
  offset: z.coerce.number().int().min(0).default(0),
});
function distance([x, y]: [number, number], [a, b]: [number, number]) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b - y) * rad) / 2) ** 2 +
    Math.cos(y * rad) * Math.cos(b * rad) * Math.sin(((a - x) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
const from = alias(d, 'origin_place'),
  to = alias(d, 'end_place');
export function roadStore(ctx: AppContext) {
  const { db } = ctx.database;
  const total = sql<number>`round(sum(${g.km})::numeric,2)::float8`;
  const minutes = sql<
    number | null
  >`case when count(*)=count(${g.minutes}) then sum(${g.minutes})::integer end`;
  async function candidates() {
    const observations = db
      .select({
        segment: reports.segmentId,
        last: sql<string>`max(${reports.observed})`.as('last_report'),
        hazard:
          sql<boolean>`bool_or(${reports.condition} in ('blocked','dangerous') or exists(select 1 from road_report_flags f where f.report_id=${reports.id} and f.resolved_at is null and f.kind='dangerous'))`.as(
            'hazard',
          ),
      })
      .from(reports)
      .where(and(visibleJourney(), eq(reports.status, 'published')))
      .groupBy(reports.segmentId)
      .as('obs');
    return db
      .select({
        id: r.id,
        name: r.name,
        slug: r.slug,
        difficulty: r.difficulty,
        season: r.season,
        interests: r.interests,
        seasons: r.seasons,
        restricted: r.restricted,
        published: r.published,
        version: r.version,
        km: total,
        minutes,
        origin: sql<string>`(array_agg(${from.name} order by ${g.position}))[1]`,
        surfaces: sql<string[]>`array_remove(array_agg(distinct ${g.surface} order by ${g.surface}), null)`,
        reported: sql<string | null>`max(${observations.last})`,
        hazard: sql<boolean>`coalesce(bool_or(${observations.hazard}),false)`,
        covered: sql<number>`count(*) filter(where ${observations.last}::date>=current_date-90)::float8/count(*)`,
      })
      .from(r)
      .innerJoin(g, eq(g.routeId, r.id))
      .innerJoin(from, eq(from.id, g.origin))
      .innerJoin(to, eq(to.id, g.end))
      .leftJoin(observations, eq(observations.segment, g.id))
      .where(eq(r.published, true))
      .groupBy(r.id)
      .having(sql`bool_and(${from.published} and ${to.published})`);
  }
  function list(admin: boolean, q: z.infer<typeof filters>, key?: string) {
    return db
      .select({
        id: r.id,
        name: r.name,
        slug: r.slug,
        published: r.published,
        difficulty: r.difficulty,
        season: r.season,
        interests: r.interests,
        seasons: r.seasons,
        restricted: r.restricted,
        version: r.version,
        km: total,
        minutes,
      })
      .from(r)
      .innerJoin(g, eq(g.routeId, r.id))
      .innerJoin(from, eq(from.id, g.origin))
      .innerJoin(to, eq(to.id, g.end))
      .where(
        and(
          admin ? undefined : eq(r.published, true),
          key ? eq(r.slug, key) : undefined,
          q.q ? sql`strpos(lower(${r.name}), lower(${q.q})) > 0` : undefined,
          q.difficulty ? eq(r.difficulty, q.difficulty) : undefined,
        ),
      )
      .groupBy(r.id)
      .having(
        and(
          admin ? undefined : sql`bool_and(${from.published} and ${to.published})`,
          q.maxKm ? sql`${total}<=${q.maxKm}` : undefined,
          q.destination ? sql`bool_or(${g.origin}=${q.destination} or ${g.end}=${q.destination})` : undefined,
          q.province
            ? sql`bool_or(${from.province}=${q.province} or ${to.province}=${q.province})`
            : undefined,
        ),
      )
      .orderBy(asc(r.name), r.id)
      .limit(20)
      .offset(q.offset);
  }
  async function read(admin: boolean, key: string) {
    const [row] = await list(admin, { offset: 0 }, key);
    if (!row) throw new NotFoundError();
    const parts = await db
      .select({ segment: g, from, to })
      .from(g)
      .innerJoin(from, eq(g.origin, from.id))
      .innerJoin(to, eq(g.end, to.id))
      .innerJoin(r, eq(g.routeId, r.id))
      .where(
        and(
          eq(g.routeId, row.id),
          eq(r.version, row.version),
          admin ? undefined : and(eq(from.published, true), eq(to.published, true)),
        ),
      )
      .orderBy(g.position);
    if (!parts.length) throw new NotFoundError();
    let cumulative = 0;
    const ids = parts.flatMap((p) => [p.from.id, p.to.id]);
    const points = await db
      .select()
      .from(services)
      .where(inArray(services.destinationId, ids))
      .orderBy(services.name);
    return detail.parse({
      ...row,
      services: points,
      segments: parts.map((p) => ({
        ...p.segment,
        from: p.from,
        to: p.to,
        cumulative: +(cumulative += p.segment.km).toFixed(2),
      })),
    });
  }
  async function save(input: z.infer<typeof routeForm>, staffId: string, id?: string) {
    const { segments, version, ...value } = input;
    const conflict = () => new AppError(409, 'conflict', 'Refresh the route and check its checkpoints.');
    try {
      return await db.transaction(async (tx) => {
        const ids = [...new Set(segments.flatMap((s) => [s.origin, s.end]))];
        const stops = await tx.select().from(d).where(inArray(d.id, ids)).orderBy(d.id).for('share');
        if (stops.length !== ids.length || (value.published && stops.some((p) => !p.published)))
          throw conflict();
        const [row] = id
          ? await tx
              .update(r)
              .set({ ...value, version: sql`${r.version}+1` })
              .where(and(eq(r.id, id), eq(r.version, version ?? 0)))
              .returning()
          : await tx.insert(r).values(value).returning();
        if (!row) throw conflict();
        const old = await tx.select().from(g).where(eq(g.routeId, row.id)).for('update');
        const keep = segments.flatMap((s) => (s.id ? [s.id] : []));
        if (keep.length !== new Set(keep).size) throw conflict();
        const removed = old.filter((s) => !keep.includes(s.id)).map((s) => s.id);
        if (removed.length) {
          const [used] = await tx
            .select({ id: reports.id })
            .from(reports)
            .where(
              or(
                inArray(reports.segmentId, removed),
                sql`exists (select 1 from jsonb_array_elements(${reports.journey}) leg where leg->>'id' in (${sql.join(
                  removed.map((id) => sql`${id}`),
                  sql`, `,
                )}))`,
              ),
            )
            .limit(1);
          if (used) throw conflict();
          await tx.delete(g).where(inArray(g.id, removed));
        }
        await tx
          .update(g)
          .set({ position: sql`-${g.position}-1` })
          .where(eq(g.routeId, row.id));
        for (const [position, s] of segments.entries()) {
          const { id: segmentId, track, ...rest } = s;
          let km = s.km;
          if (track.length) {
            const a = stops.find((p) => p.id === s.origin)!;
            const b = stops.find((p) => p.id === s.end)!;
            if (
              distance(track[0]!, [a.longitude, a.latitude]) > 10 ||
              distance(track.at(-1)!, [b.longitude, b.latitude]) > 10
            )
              throw conflict();
            km = +track
              .slice(1)
              .reduce((n, p, i) => n + distance(track[i]!, p), 0)
              .toFixed(3);
          }
          if (!km || km > 3000) throw new AppError(400, 'validation_failed', 'Check the track distance.');
          const record = { ...rest, routeId: row.id, position, km, track };
          if (segmentId) {
            if (!old.some((o) => o.id === segmentId && o.origin === s.origin && o.end === s.end))
              throw conflict();
            await tx.update(g).set(record).where(eq(g.id, segmentId));
          } else await tx.insert(g).values(record);
        }
        await recordAudit(
          tx,
          {
            actor: { type: 'staff', id: staffId },
            action: id ? 'route.updated' : 'route.created',
            subject: { type: 'route', id: row.id },
            data: { published: value.published },
          },
          ctx.ipSecret,
        );
        return { id: row.id };
      });
    } catch (e) {
      if (e instanceof Error && (e.cause as { code?: string })?.code === '23505') throw conflict();
      throw e;
    }
  }
  return { read, list, save, candidates };
}
