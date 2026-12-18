import { pgTable, uuid, text, timestamp, integer, index } from 'drizzle-orm/pg-core';
import { users, staffAccounts } from '../auth/auth.tables.js';
const at = () => timestamp({ withTimezone: true });
export const articles = pgTable(
  'articles',
  {
    id: uuid().primaryKey().defaultRandom(),
    kind: text().notNull(),
    title: text().notNull(),
    slug: text().notNull().unique(),
    body: text().notNull(),
    source: text(),
    field: text(),
    position: integer().notNull(),
    starts: at(),
    expires: at(),
    status: text().notNull().default('draft'),
    author: uuid().references(() => staffAccounts.id, { onDelete: 'set null' }),
    reviewer: uuid().references(() => users.id, { onDelete: 'set null' }),
    reviewed: at(),
    version: integer().notNull().default(1),
  },
  (t) => [index('published_content').on(t.kind, t.status, t.position)],
);
export const messages = pgTable(
  'contact_messages',
  {
    id: uuid().primaryKey(),
    sealed: text().notNull(),
    status: text().notNull().default('new'),
    createdAt: at().notNull().defaultNow(),
    updatedAt: at().notNull().defaultNow(),
  },
  (t) => [index('contact_status').on(t.status, t.createdAt)],
);
