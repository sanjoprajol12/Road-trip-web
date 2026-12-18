import { pgTable, uuid, timestamp } from 'drizzle-orm/pg-core';
import { users } from '../auth/auth.tables.js';
export const deletionRequests = pgTable('deletion_requests', {
  userId: uuid()
    .primaryKey()
    .references(() => users.id),
  requestedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  earliest: timestamp({ withTimezone: true }).notNull(),
});
