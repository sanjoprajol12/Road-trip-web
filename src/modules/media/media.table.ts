import { pgTable, uuid, text, integer, boolean, timestamp } from 'drizzle-orm/pg-core';
export const media = pgTable('media', {
  id: uuid().primaryKey(),
  alt: text().notNull(),
  credit: text(),
  bytes: integer().notNull(),
  width: integer().notNull(),
  height: integer().notNull(),
  approved: boolean().notNull().default(false),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});
