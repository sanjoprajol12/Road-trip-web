import { jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { staffAccounts } from '../auth/auth.tables.js';

export const settings = pgTable(
  'settings',
  {
    group: text().notNull(),
    key: text().notNull(),
    value: jsonb().notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedByStaffId: uuid().references(() => staffAccounts.id, { onDelete: 'set null' }),
  },
  (table) => [primaryKey({ columns: [table.group, table.key] })],
);
