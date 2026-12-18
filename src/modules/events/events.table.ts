import { pgTable, uuid, text, integer, timestamp, index, boolean, uniqueIndex } from 'drizzle-orm/pg-core';
import { users } from '../auth/auth.tables.js';
import { roads } from '../roads/roads.table.js';
const id = () => uuid().primaryKey().defaultRandom();
const rider = () =>
  uuid()
    .notNull()
    .references(() => users.id);
export const events = pgTable(
  'events',
  {
    id: id(),
    hostId: rider(),
    routeId: uuid().references(() => roads.id, { onDelete: 'set null' }),
    name: text().notNull(),
    description: text().notNull(),
    meeting: text().notNull(),
    starts: timestamp({ withTimezone: true }).notNull(),
    capacity: integer().notNull(),
    private: boolean().notNull(),
    approval: boolean().notNull(),
    status: text().notNull().default('draft'),
    announcement: text(),
  },
  (t) => [index('event_listing').on(t.status, t.starts)],
);
export const participants = pgTable(
  'event_participants',
  {
    id: id(),
    eventId: uuid()
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    userId: rider(),
    status: text().notNull(),
    queuedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('event_user').on(t.eventId, t.userId),
    index('event_queue').on(t.eventId, t.status, t.queuedAt),
  ],
);
