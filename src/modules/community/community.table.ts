import { sql } from 'drizzle-orm';
import { jsonb, pgTable, uuid, text, timestamp, index, uniqueIndex, boolean } from 'drizzle-orm/pg-core';
import { users } from '../auth/auth.tables.js';
import { segments, services } from '../roads/roads.table.js';
const id = () => uuid().primaryKey().defaultRandom();
const owner = () =>
  uuid()
    .notNull()
    .references(() => users.id);
const when = () => timestamp({ withTimezone: true }).notNull().defaultNow();
export const reports = pgTable(
  'road_reports',
  {
    id: id(),
    authorId: owner(),
    segmentId: uuid()
      .notNull()
      .references(() => segments.id, { onDelete: 'restrict' }),
    observed: text().notNull(),
    condition: text().notNull(),
    note: text().notNull(),
    experience: jsonb(),
    journey: jsonb().notNull().default([]),
    status: text().notNull().default('pending'),
    reason: text(),
    createdAt: when(),
    updatedAt: when(),
  },
  (t) => [
    index('reports_segment').on(t.segmentId, t.status, t.observed),
    index('reports_queue').on(t.status, t.createdAt),
    index('reports_owner').on(t.authorId, t.createdAt),
  ],
);
export const notices = pgTable(
  'rider_notifications',
  {
    id: id(),
    userId: owner(),
    kind: text().notNull(),
    subjectId: uuid().notNull(),
    status: text().notNull(),
    seen: boolean().notNull().default(false),
    createdAt: when(),
  },
  (t) => [index('notices_user').on(t.userId, t.createdAt)],
);

export const flags = pgTable(
  'road_report_flags',
  {
    id: id(),
    reportId: uuid()
      .notNull()
      .references(() => reports.id, { onDelete: 'cascade' }),
    riderId: owner(),
    kind: text().notNull(),
    createdAt: when(),
    resolvedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    uniqueIndex('one_flag_per_rider').on(t.reportId, t.riderId),
    index('flags_open').on(t.resolvedAt, t.reportId),
  ],
);

export const reportPhotos = pgTable(
  'road_report_photos',
  {
    id: id(),
    reportId: uuid()
      .notNull()
      .references(() => reports.id, { onDelete: 'cascade' }),
    alt: text().notNull(),
    credit: text().notNull(),
    webp: text().notNull(),
    createdAt: when(),
  },
  (t) => [index('photos_by_report').on(t.reportId, t.createdAt)],
);
export const ridePreferences = pgTable('rider_route_preferences', {
  userId: owner().primaryKey(),
  preferences: jsonb().notNull(),
});

export const serviceNotes = pgTable(
  'service_observations',
  {
    id: id(),
    serviceId: uuid().references(() => services.id, { onDelete: 'set null' }),
    serviceName: text().notNull(),
    authorId: owner(),
    observed: text().notNull(),
    note: text().notNull(),
    status: text().notNull().default('pending'),
    reason: text(),
    createdAt: when(),
    updatedAt: when(),
  },
  (t) => [
    index('service_observations_public').on(t.serviceId, t.status, t.observed),
    index('service_observations_owner').on(t.authorId, t.createdAt),
    index('service_observations_pending').on(t.status, t.createdAt),
  ],
);

export const serviceFlags = pgTable(
  'service_observation_flags',
  {
    id: id(),
    observationId: uuid()
      .notNull()
      .references(() => serviceNotes.id, { onDelete: 'cascade' }),
    riderId: owner(),
    kind: text().notNull(),
    createdAt: when(),
    resolvedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    uniqueIndex('service_flags_one_open')
      .on(t.observationId, t.riderId)
      .where(sql`${t.resolvedAt} is null`),
    index('service_flags_owner').on(t.riderId, t.createdAt),
  ],
);

export const inboxPreferences = pgTable('inbox_preferences', {
  userId: owner().primaryKey(),
  roadFlags: boolean().notNull().default(true),
  serviceFlags: boolean().notNull().default(true),
});
