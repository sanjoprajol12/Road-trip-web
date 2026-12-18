import type { Db } from '../../database/client.js';
import { notices } from './community.table.js';

// Share the outcome only. Author feedback and other reporters stay private.
export async function notifyReporters(
  tx: Pick<Db, 'insert'>,
  reporters: { id: string }[],
  kind: 'report_flag' | 'service_flag',
  subjectId: string,
  status: string,
) {
  for (let start = 0; start < reporters.length; start += 500) {
    await tx
      .insert(notices)
      .values(reporters.slice(start, start + 500).map(({ id }) => ({ userId: id, kind, subjectId, status })));
  }
}
