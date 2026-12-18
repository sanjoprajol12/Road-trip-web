import { pgTable, uuid, text, timestamp, index, integer, jsonb, uniqueIndex } from 'drizzle-orm/pg-core';
import { users } from '../auth/auth.tables.js';
const id = () => uuid().primaryKey().defaultRandom();
const user = () =>
  uuid()
    .notNull()
    .references(() => users.id);
export const trips = pgTable(
  'trips',
  {
    id: id(),
    ownerId: user(),
    name: text().notNull(),
    start: text().notNull(),
    end: text().notNull(),
    plan: jsonb().notNull(),
    version: integer().notNull().default(1),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('trips_owner').on(t.ownerId, t.start)],
);
export const members = pgTable(
  'trip_members',
  {
    id: id(),
    tripId: uuid()
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    userId: user(),
    role: text().notNull(),
    expires: timestamp({ withTimezone: true }),
    privateNote: text(),
  },
  (t) => [uniqueIndex('trip_user').on(t.tripId, t.userId), index('trip_members_user').on(t.userId)],
);
