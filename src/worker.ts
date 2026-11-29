import { loadEnv } from './config/env.js';
import { createMailer } from './common/mail.js';
import { createDatabase } from './database/client.js';
import { emailJobKey, ensureEmailQueue, sealPlainEmailJobs, workEmails } from './jobs/email.js';
import { createQueue } from './jobs/queue.js';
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
// Emails queued before session 13 were stored in plain text: encrypt the waiting ones, delete finished ones.
const database = createDatabase(env.DATABASE_URL);
const plain = await sealPlainEmailJobs(database.db, mailKey);
await database.pool.end();
if (plain.sealed || plain.deleted) logger.info(plain, 'plain email jobs sealed or deleted');
await workEmails(queue, mailer, mailKey);
logger.info('worker started');

async function shutdown(signal: string) {
  logger.info({ signal }, 'worker shutting down');
  await queue.stop({ graceful: true, timeout: 10_000 });
  mailer.close();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
