import { eq, and, inArray } from 'drizzle-orm';
import type { Db } from '../../database/client.js';
import { inboxPreferences, notices } from './community.table.js';

// Share the outcome only. Author feedback and other reporters stay private.
export async function notifyReporters(
  tx: Pick<Db, 'insert' | 'select'>,
  reporters: { id: string }[],
  kind: 'report_flag' | 'service_flag',
  subjectId: string,
  status: string,
) {
  for (let start = 0; start < reporters.length; start += 500) {
    const batch = reporters.slice(start, start + 500);
    const setting = kind === 'report_flag' ? inboxPreferences.roadFlags : inboxPreferences.serviceFlags;
    const muted = new Set(
      (
        await tx
          .select({ id: inboxPreferences.userId })
          .from(inboxPreferences)
          .where(
            and(
              inArray(
                inboxPreferences.userId,
                batch.map((r) => r.id),
              ),
              eq(setting, false),
            ),
          )
      ).map((r) => r.id),
    );
    const enabled = batch.filter((r) => !muted.has(r.id));
    if (!enabled.length) continue;
    await tx.insert(notices).values(enabled.map(({ id }) => ({ userId: id, kind, subjectId, status })));
  }
}
