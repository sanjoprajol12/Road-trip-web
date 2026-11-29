import { loadEnv } from './config/env.js';
import { createMailer } from './common/mail.js';
import { ensureEmailQueue, workEmails } from './jobs/email.js';
import { createQueue } from './jobs/queue.js';
import { createLogger } from './logger.js';

// Background process (TD-13): `npm run worker`. Same codebase and env as the API, separate process.
const env = loadEnv();
const logger = createLogger(env.LOG_LEVEL);
const queue = createQueue(env.DATABASE_URL, { worker: true });
const mailer = createMailer(env);

queue.on('error', (err) => logger.error({ err }, 'queue error'));

await queue.start();
await ensureEmailQueue(queue);
await workEmails(queue, mailer);
logger.info('worker started');

async function shutdown(signal: string) {
  logger.info({ signal }, 'worker shutting down');
  await queue.stop({ graceful: true, timeout: 10_000 });
  mailer.close();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
