import { pgTable, uuid, text, doublePrecision, index, timestamp, primaryKey } from 'drizzle-orm/pg-core';
import { users } from '../auth/auth.tables.js';
export const places = pgTable(
  'places',
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    category: text().notNull(),
    description: text().notNull(),
    latitude: doublePrecision().notNull(),
    longitude: doublePrecision().notNull(),
    source: text().notNull(),
    confirmed: text().notNull(),
    authorId: uuid().references(() => users.id),
    status: text().notNull().default('pending'),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('places_status').on(t.status, t.category)],
);
export const saved = pgTable(
  'saved_items',
  {
    userId: uuid()
      .notNull()
      .references(() => users.id),
    kind: text().notNull(),
    itemId: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.kind, t.itemId] })],
);
