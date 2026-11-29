import { sql } from 'drizzle-orm';
import { bigint, check, index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// Append-only history of staff decisions and security events (DATABASE_DESIGN §3.13).
// The app role may only INSERT and SELECT; a trigger refuses UPDATE and DELETE for everyone.
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    occurredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    actorType: text().notNull(),
    // No FK: the entry must survive the deletion of the account that acted.
    actorId: uuid(),
    action: text().notNull(),
    subjectType: text(),
    subjectId: text(),
    data: jsonb().notNull().default({}),
    ipHmac: text(),
    requestId: text(),
  },
  (t) => [
    check('audit_logs_actor_type', sql`${t.actorType} in ('rider', 'staff', 'system')`),
    check('audit_logs_actor_id', sql`${t.actorType} = 'system' or ${t.actorId} is not null`),
    check('audit_logs_action_format', sql`${t.action} ~ '^[a-z_]+(\\.[a-z_]+)+$'`),
    index('audit_logs_subject_idx').on(t.subjectType, t.subjectId, t.occurredAt.desc()),
    index('audit_logs_actor_idx').on(t.actorType, t.actorId),
  ],
);
