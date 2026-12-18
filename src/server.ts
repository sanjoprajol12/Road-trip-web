import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { createDatabase } from './database/client.js';
import { emailJobKey, ensureEmailQueue, queueEmail } from './jobs/email.js';
import { createQueue } from './jobs/queue.js';
import { createLogger } from './logger.js';
import { pwnedPasswordsCheck } from './modules/auth/password.js';

const env = loadEnv();
const logger = createLogger(env.LOG_LEVEL);
const database = createDatabase(env.DATABASE_URL);
// The API only sends jobs; the worker process delivers them (TD-13, TD-16).
const queue = createQueue(env.DATABASE_URL, { worker: false });
const mailKey = emailJobKey(env.MFA_ENCRYPTION_KEY);
queue.on('error', (err) => logger.error({ err }, 'queue error'));
await queue.start();
await ensureEmailQueue(queue);

const app = createApp({
  database,
  mediaRoot: env.NODE_ENV === 'production' ? undefined : 'storage/media',
  logger,
  allowedOrigins: [env.APP_URL, env.ADMIN_URL],
  rateLimitPerMinute: env.RATE_LIMIT_PER_MINUTE,
  exposeDocs: env.NODE_ENV !== 'production',
  appUrl: env.APP_URL,
  adminUrl: env.ADMIN_URL,
  ipHmacSecret: env.IP_HMAC_SECRET,
  mfaEncryptionKey: env.MFA_ENCRYPTION_KEY,
  sendMail: (m) => queueEmail(queue, m, mailKey),
  breachCheck: env.BREACHED_PASSWORD_CHECK
    ? pwnedPasswordsCheck(fetch, (err) => logger.warn({ err }, 'breached-password check unavailable'))
    : undefined,
  riderEmailVerification: env.RIDER_EMAIL_VERIFICATION_MODE,
});
if (env.RIDER_EMAIL_VERIFICATION_MODE === 'local-demo')
  logger.warn('Rider email verification is waived for a local demonstration (RIDER_EMAIL_VERIFICATION_MODE)');

const server = app.listen(env.PORT, () => logger.info({ port: env.PORT }, 'API listening'));

// Finish in-flight requests, then close the pool, so deploys never cut a request mid-transaction.
function shutdown(signal: string) {
  logger.info({ signal }, 'shutting down');
  server.close(() => {
    queue
      .stop({ graceful: true, timeout: 5_000 })
      .then(() => database.pool.end())
      .finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
