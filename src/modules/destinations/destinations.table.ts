import { sql } from 'drizzle-orm';
import { check, pgTable, uuid, text, doublePrecision, boolean, jsonb, timestamp } from 'drizzle-orm/pg-core';
import { media } from '../media/media.table.js';
export const destinations = pgTable(
  'destinations',
  {
    id: uuid().primaryKey().defaultRandom(),
    slug: text().notNull().unique(),
    name: text().notNull(),
    province: text().notNull(),
    district: text().notNull(),
    locality: text().notNull(),
    latitude: doublePrecision().notNull(),
    longitude: doublePrecision().notNull(),
    description: text().notNull(),
    facts: jsonb()
      .notNull()
      .$type<{ kind: string; detail: string; source: string; confirmed: string | null }[]>(),
    imageId: uuid().references(() => media.id, { onDelete: 'restrict' }),
    published: boolean().notNull().default(false),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'coordinates_nepal',
      sql`${t.latitude} between 26.3 and 30.5 and ${t.longitude} between 80 and 88.3`,
    ),
  ],
);
