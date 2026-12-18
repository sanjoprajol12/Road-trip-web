import { hkdfSync } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { MailMessage, createMailer } from '../common/mail.js';
import type { Db } from '../database/client.js';
import { decrypt, encrypt } from '../modules/auth/crypto.js';
import type { Queue } from './queue.js';

export const EMAIL_QUEUE = 'email.send';

const message = z.object({
  to: z.email(),
  subject: z.string().min(1).max(200),
  text: z.string().min(1),
  html: z.string().min(1).optional(),
});

// Queued emails hold one-time links (set-up links, invitations, resets, confirmations) and addresses, and
// pg-boss keeps job data in its tables (queued up to 14 days, finished 7 days). So the job holds only
// AES-256-GCM ciphertext (session 13): `{ v: 1, sealed }`. The key is derived with HKDF-SHA256 from
// MFA_ENCRYPTION_KEY under its own label, so it is never the same key as the TOTP secrets' and needs no new
// setting; rotating MFA_ENCRYPTION_KEY also rotates it (drain the email queue first: see
// ACCOUNT_AND_SESSION_POLICY §4).
const sealedJob = z.object({ v: z.literal(1), sealed: z.string().min(1) });
type SealedJob = z.infer<typeof sealedJob>;

export const emailJobKey = (mfaKeyHex: string) =>
  Buffer.from(
    hkdfSync('sha256', Buffer.from(mfaKeyHex, 'hex'), Buffer.alloc(0), 'mrn email job v1', 32),
  ).toString('hex');

export function sealEmail(m: MailMessage, key: string): SealedJob {
  return { v: 1, sealed: encrypt(JSON.stringify(message.parse(m)), key) };
}

/** Reads a job's message: sealed (current) or plain (queued before session 13). Errors never include it. */
export function openEmail(data: unknown, key: string): MailMessage {
  const job = sealedJob.safeParse(data);
  if (!job.success) return message.parse(data); // older plain job: still delivered, never lost
  let opened: unknown;
  try {
    opened = JSON.parse(decrypt(job.data.sealed, key)); // a JSON.parse error would quote the text: keep it here
  } catch {
    throw new Error('queued email could not be decrypted (wrong key or altered job)');
  }
  return message.parse(opened);
}

export async function ensureEmailQueue(queue: Queue) {
  await queue.createQueue(EMAIL_QUEUE, { retryLimit: 5, retryDelay: 30, retryBackoff: true });
}

/** Called by API code: the email is sent later by the worker, so a slow mail server never slows a request. */
export function queueEmail(queue: Queue, m: MailMessage, key: string) {
  return queue.send(EMAIL_QUEUE, sealEmail(m, key));
}

/**
 * A send failure without personal data. pg-boss stores a failed job's error with every own property
 * (serialize-error) in `pgboss.job.output`, and nodemailer's errors carry the recipients (`rejected`,
 * `recipient`) and the server's reply, which often quotes the address. Only nodemailer's code, the SMTP
 * status and the SMTP stage are kept: enough to tell a refused recipient from a down server.
 */
export function sanitizeMailError(err: unknown): Error {
  const e = (err ?? {}) as { code?: unknown; responseCode?: unknown; command?: unknown };
  const code = typeof e.code === 'string' && /^[A-Z_]{2,40}$/.test(e.code) ? e.code : 'unknown';
  const smtp = typeof e.responseCode === 'number' ? e.responseCode : 'none';
  const stage = typeof e.command === 'string' && /^[A-Z ]{2,20}$/.test(e.command) ? e.command : 'none';
  const safe = new Error(`email delivery failed (code ${code}, smtp ${smtp}, stage ${stage})`);
  safe.name = 'EmailDeliveryError';
  return safe;
}

/** The job handler: opens each email and sends it; a failure is rethrown without personal data (retried). */
export function deliverEmails(mailer: Pick<ReturnType<typeof createMailer>, 'send'>, key: string) {
  return async (jobs: { data: unknown }[]) => {
    for (const job of jobs) {
      const m = openEmail(job.data, key);
      try {
        await mailer.send(m);
      } catch (err) {
        throw sanitizeMailError(err);
      }
    }
  };
}

export function workEmails(queue: Queue, mailer: ReturnType<typeof createMailer>, key: string) {
  return queue.work<unknown>(EMAIL_QUEUE, deliverEmails(mailer, key));
}

/**
 * Worker start-up and every 10 minutes after (sessions 13 and 15): encrypts plain email jobs still waiting to be
 * sent, and deletes finished plain ones (completed, failed or cancelled: history only, holding links in plain
 * text). Plain jobs can still appear while an API process from before session 13 is running during a deploy.
 * Idempotent and safe to run from several workers at once (each UPDATE re-checks its conditions).
 */
export async function sealPlainEmailJobs(db: Db, key: string) {
  const waiting = await db.execute<{ id: string; data: unknown }>(
    sql`select id, data from pgboss.job where name = ${EMAIL_QUEUE} and state in ('created', 'retry') and not (data ? 'sealed')`,
  );
  let sealed = 0;
  for (const row of waiting.rows) {
    const parsed = message.safeParse(row.data);
    if (!parsed.success) continue; // not an email we wrote; left for the worker to fail visibly
    const r = await db.execute(
      sql`update pgboss.job set data = ${JSON.stringify(sealEmail(parsed.data, key))}::jsonb
          where id = ${row.id} and name = ${EMAIL_QUEUE} and state in ('created', 'retry') and not (data ? 'sealed')`,
    );
    sealed += r.rowCount ?? 0;
  }
  const removed = await db.execute(
    sql`delete from pgboss.job where name = ${EMAIL_QUEUE} and state in ('completed', 'failed', 'cancelled') and not (data ? 'sealed')`,
  );
  return { sealed, deleted: removed.rowCount ?? 0 };
}
