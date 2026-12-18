import { and, eq, inArray } from 'drizzle-orm';
import { auditLogs } from '../audit/audit.table.js';
import type { Db } from '../../database/client.js';
import { staffAccounts, users } from '../../modules/auth/auth.tables.js';
import { AppError } from '../errors.js';

// Removing a link cannot be used to review one's own earlier submissions.
export async function requireIndependentReviewer(
  tx: Db,
  staffId: string,
  ownerId: string,
  others: string[] = [],
) {
  const ids = [...new Set([ownerId, ...others])];
  const [staff] = await tx
    .select({ linked: staffAccounts.linkedUserId, email: staffAccounts.email })
    .from(staffAccounts)
    .where(eq(staffAccounts.id, staffId))
    .for('update');
  const owners = await tx.select({ email: users.email }).from(users).where(inArray(users.id, ids));
  const [historical] = await tx
    .select({ id: auditLogs.id })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.actorId, staffId),
        eq(auditLogs.action, 'staff.rider_linked'),
        inArray(auditLogs.subjectId, ids),
      ),
    )
    .limit(1);
  if (
    !staff ||
    owners.length !== ids.length ||
    owners.some((o) => staff.email === o.email) ||
    (staff.linked && ids.includes(staff.linked)) ||
    historical
  )
    throw new AppError(403, 'forbidden', 'An independent reviewer is required.');
}
