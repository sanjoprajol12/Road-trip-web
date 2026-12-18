import { and, eq, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import type { Db } from '../../database/client.js';
import { AppError } from '../../common/errors.js';
import { roads as r, segments as g } from '../roads/roads.table.js';
import { destinations } from '../destinations/destinations.table.js';

export const routeLink = z.strictObject({ id: z.uuid(), version: z.number().int().positive() });
export const routeInfo = z.object({
  reference: z.uuid(),
  slug: z.string(),
  name: z.string(),
  checkpoint: z.string().optional(),
  legs: z.array(
    z.object({
      segment: z.uuid(),
      from: z.string(),
      to: z.string(),
      km: z.number(),
      minutes: z.number().nullable(),
      surface: z.string().nullable(),
    }),
  ),
});
type Stop = { kind: string; reference: string | null; route?: z.infer<typeof routeLink> | undefined };
const from = alias(destinations, 'start_point'),
  to = alias(destinations, 'end_point');

// Resolve all linked stops together. Never return part of a route with a hidden checkpoint.
export async function resolveRoutes(db: Db, stops: Stop[], saving = false) {
  const linked = stops.filter((s) => s.kind === 'segment' || s.kind === 'route' || s.kind === 'destination');
  const ids = [...new Set(linked.flatMap((s) => (s.route ? [s.route.id] : [])))];
  if (!linked.length) return [];
  const query = db
    .select({
      id: r.id,
      slug: r.slug,
      name: r.name,
      version: r.version,
      segment: g.id,
      origin: g.origin,
      end: g.end,
      from: from.name,
      to: to.name,
      visibleFrom: from.published,
      visibleTo: to.published,
      km: g.km,
      minutes: g.minutes,
      surface: g.surface,
    })
    .from(r)
    .innerJoin(g, eq(g.routeId, r.id))
    .innerJoin(from, eq(from.id, g.origin))
    .innerJoin(to, eq(to.id, g.end))
    .where(and(eq(r.published, true), inArray(r.id, ids)))
    .orderBy(r.id, g.position);
  const rows = await (saving ? query.for('share') : query);
  return linked.flatMap((stop) => {
    const parts = rows.filter((p) => p.id === stop.route?.id);
    const road = parts[0];
    const checkpoint =
      stop.kind === 'destination'
        ? parts
            .flatMap((p) => [[p.origin, p.from] as const, [p.end, p.to] as const])
            .find(([id]) => id === stop.reference)?.[1]
        : undefined;
    const legs =
      stop.kind === 'destination'
        ? []
        : parts.filter((p) => (stop.kind === 'route' ? p.id : p.segment) === stop.reference);
    if (
      !road ||
      road.version !== stop.route?.version ||
      (!checkpoint && !legs.length) ||
      parts.some((p) => !p.visibleFrom || !p.visibleTo)
    ) {
      if (saving)
        throw new AppError(
          409,
          'conflict',
          'A route changed or is unavailable. Remove it or select it again.',
        );
      return [];
    }
    return [{ reference: stop.reference, slug: road.slug, name: road.name, checkpoint, legs }];
  });
}
