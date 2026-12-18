import { pgTable, uuid, text, timestamp, uniqueIndex, index } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { users, staffAccounts } from '../auth/auth.tables.js';
export const claims = pgTable(
  'verification_claims',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => users.id),
    kind: text().notNull(),
    evidence: text().notNull(),
    status: text().notNull().default('pending'),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('claims_one_active')
      .on(t.userId, t.kind)
      .where(sql`${t.status} in ('pending','approved','suspended')`),
    index('claims_status').on(t.status, t.createdAt),
  ],
);
export const decisions = pgTable(
  'claim_decisions',
  {
    id: uuid().primaryKey().defaultRandom(),
    claimId: uuid()
      .notNull()
      .references(() => claims.id),
    staffId: uuid().references(() => staffAccounts.id, { onDelete: 'set null' }),
    status: text().notNull(),
    reason: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('decision_history').on(t.claimId, t.createdAt)],
);
