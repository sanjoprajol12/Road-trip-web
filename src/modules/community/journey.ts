import { and, eq, inArray, sql, type SQLWrapper } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db } from '../../database/client.js';
import { AppError, NotFoundError } from '../../common/errors.js';
import { destinations } from '../destinations/destinations.table.js';
import { roads, segments } from '../roads/roads.table.js';
import { reports } from './community.table.js';

// Hide the entire story if a referenced segment, route or checkpoint leaves the public catalogue.
export function visibleJourney(journey: SQLWrapper = reports.journey) {
  return sql`not exists (
 select 1 from jsonb_array_elements(${journey}) j
 left join route_segments leg on leg.id=(j->>'id')::uuid
 left join routes road on road.id=leg.route_id
 where road.published is not true or exists (
 select 1 from route_segments rs join destinations d on d.id in (rs.origin,rs."end")
 where rs.route_id=road.id and not d.published))`;
}

export async function resolveJourney(tx: Pick<Db, 'select'>, primary: string, ids: string[] = []) {
  const selected = [...new Set([primary, ...ids])];
  const invalid = () => new AppError(400, 'invalid_journey', 'Select up to 40 segments on published routes.');
  if (selected.length > 40) throw invalid();
  const start = alias(destinations, 'leg_start'),
    finish = alias(destinations, 'leg_finish');
  const legs = await tx
    .select({
      id: segments.id,
      from: start.name,
      to: finish.name,
      route: roads.name,
      routeId: roads.id,
      position: segments.position,
    })
    .from(segments)
    .innerJoin(roads, eq(roads.id, segments.routeId))
    .innerJoin(start, eq(start.id, segments.origin))
    .innerJoin(finish, eq(finish.id, segments.end))
    .where(
      and(
        inArray(segments.id, selected),
        eq(roads.published, true),
        sql`not exists(select 1 from route_segments rs join destinations d on d.id in (rs.origin,rs."end") where rs.route_id=${roads.id} and not d.published)`,
      ),
    )
    .orderBy(roads.id, segments.position)
    .for('share');
  if (!legs.some((l) => l.id === primary)) throw new NotFoundError();
  if (legs.length !== selected.length) throw invalid();
  if (!ids.length) return [];
  const byId = new Map(legs.map((l) => [l.id, l]));
  const order = [...new Set(selected.map((id) => byId.get(id)!.routeId))];
  return legs
    .sort((a, b) => order.indexOf(a.routeId) - order.indexOf(b.routeId) || a.position - b.position)
    .map(({ id, from, to, route }) => ({ id, from, to, ...(order.length > 1 ? { route } : {}) }));
}
