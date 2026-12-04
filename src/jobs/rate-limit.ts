import { clearExpiredRateLimits } from '../common/rate-limit.js';
import type { Db } from '../database/client.js';
import type { Queue } from './queue.js';

const CLEANUP_QUEUE = 'rate-limit.cleanup';

export async function workRateLimitCleanup(queue: Queue, db: Db) {
  await queue.createQueue(CLEANUP_QUEUE);
  await queue.schedule(CLEANUP_QUEUE, '*/10 * * * *');
  await queue.work(CLEANUP_QUEUE, () => clearExpiredRateLimits(db));
}
