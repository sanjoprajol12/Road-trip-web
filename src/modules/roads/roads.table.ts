import {
  pgTable,
  uuid,
  text,
  boolean,
  integer,
  doublePrecision,
  jsonb,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { destinations } from '../destinations/destinations.table.js';
const point = () =>
  uuid()
    .notNull()
    .references(() => destinations.id, { onDelete: 'restrict' });
export const roads = pgTable('routes', {
  id: uuid().primaryKey().defaultRandom(),
  slug: text().notNull().unique(),
  name: text().notNull(),
  difficulty: text().notNull(),
  published: boolean().notNull().default(false),
  season: text(),
  interests: text().array().notNull().default([]),
  seasons: text().array().notNull().default([]),
  restricted: boolean().notNull().default(false),
  version: integer().notNull().default(1),
});
export const segments = pgTable(
  'route_segments',
  {
    id: uuid().primaryKey().defaultRandom(),
    routeId: uuid()
      .notNull()
      .references(() => roads.id, { onDelete: 'cascade' }),
    position: integer().notNull(),
    origin: point(),
    end: point(),
    km: doublePrecision().notNull(),
    minutes: integer(),
    surface: text(),
    track: jsonb().$type<[number, number][]>().notNull(),
  },
  (t) => [
    uniqueIndex('segment_order').on(t.routeId, t.position),
    index('segment_origin').on(t.origin),
    index('segment_end').on(t.end),
  ],
);
export const services = pgTable(
  'service_points',
  {
    id: uuid().primaryKey().defaultRandom(),
    destinationId: point(),
    name: text().notNull(),
    kind: text().notNull(),
    latitude: doublePrecision().notNull(),
    longitude: doublePrecision().notNull(),
    source: text().notNull(),
    confirmed: text().notNull(),
  },
  (t) => [index('services_destination').on(t.destinationId)],
);

export const rankingVersions = pgTable('route_ranking_versions', {
  version: integer().primaryKey(),
  weights: jsonb().notNull(),
});
