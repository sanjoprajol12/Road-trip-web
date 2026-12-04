import { loadEnv } from './config/env.js';
import { createMailer } from './common/mail.js';
import { createDatabase } from './database/client.js';
import { emailJobKey, ensureEmailQueue, sealPlainEmailJobs, workEmails } from './jobs/email.js';
import { createQueue } from './jobs/queue.js';
import { workRateLimitCleanup } from './jobs/rate-limit.js';
import { createLogger } from './logger.js';

// Background process (TD-13): `npm run worker`. Same codebase and env as the API, separate process.
const env = loadEnv();
const logger = createLogger(env.LOG_LEVEL);
const queue = createQueue(env.DATABASE_URL, { worker: true });
const mailer = createMailer(env);

queue.on('error', (err) => logger.error({ err }, 'queue error'));

const mailKey = emailJobKey(env.MFA_ENCRYPTION_KEY);

await queue.start();
await ensureEmailQueue(queue);
// Plain email jobs (queued by an API from before session 13, also one still running during a deploy): encrypt
// the waiting ones and delete finished ones, at start-up and every 10 minutes (ACCOUNT_AND_SESSION_POLICY §4).
const database = createDatabase(env.DATABASE_URL);
async function sweepPlainEmailJobs() {
  try {
    const plain = await sealPlainEmailJobs(database.db, mailKey);
    if (plain.sealed || plain.deleted) logger.info(plain, 'plain email jobs sealed or deleted');
  } catch (err) {
    logger.error({ err }, 'plain email job sweep failed'); // retried at the next sweep
  }
}
await sweepPlainEmailJobs();
const sweep = setInterval(() => void sweepPlainEmailJobs(), 10 * 60_000);
await workEmails(queue, mailer, mailKey);
await workRateLimitCleanup(queue, database.db);
logger.info('worker started');

async function shutdown(signal: string) {
  logger.info({ signal }, 'worker shutting down');
  clearInterval(sweep);
  await queue.stop({ graceful: true, timeout: 10_000 });
  await database.pool.end();
  mailer.close();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
