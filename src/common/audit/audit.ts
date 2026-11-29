import { createHmac } from 'node:crypto';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { auditLogs } from './audit.table.js';

export type AuditActor = { type: 'rider' | 'staff'; id: string } | { type: 'system' };

export interface AuditEntry {
  actor: AuditActor;
  /** dotted lower-case, e.g. `contribution.rejected` */
  action: string;
  subject?: { type: string; id: string };
  /** changed fields (before/after), reasons, counts. Never secrets, never full personal records. */
  data?: Record<string, unknown>;
  ip?: string;
  requestId?: string;
}

// Raw IP addresses are never stored; a keyed hash still lets staff see that two events share an address.
export function hashIp(ip: string, secret: string): string {
  return createHmac('sha256', secret).update(ip).digest('base64url');
}

/**
 * Writes one audit entry. Pass the transaction of the change it records, so both commit or neither does.
 */
export async function recordAudit(db: NodePgDatabase, entry: AuditEntry, ipSecret: string): Promise<void> {
  await db.insert(auditLogs).values({
    actorType: entry.actor.type,
    actorId: entry.actor.type === 'system' ? null : entry.actor.id,
    action: entry.action,
    subjectType: entry.subject?.type ?? null,
    subjectId: entry.subject?.id ?? null,
    data: entry.data ?? {},
    ipHmac: entry.ip ? hashIp(entry.ip, ipSecret) : null,
    requestId: entry.requestId ?? null,
  });
}
