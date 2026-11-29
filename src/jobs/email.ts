import { hkdfSync } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { MailMessage, createMailer } from '../common/mail.js';
import type { Db } from '../database/client.js';
import { decrypt, encrypt } from '../modules/auth/crypto.js';
import type { Queue } from './queue.js';

export const EMAIL_QUEUE = 'email.send';

const message = z.object({ to: z.email(), subject: z.string().min(1).max(200), text: z.string().min(1) });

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

export function workEmails(queue: Queue, mailer: ReturnType<typeof createMailer>, key: string) {
  return queue.work<unknown>(EMAIL_QUEUE, async (jobs) => {
    for (const job of jobs) await mailer.send(openEmail(job.data, key));
  });
}

/**
 * Worker start-up (session 13): encrypts plain email jobs still waiting to be sent, and deletes finished plain
 * ones (completed, failed or cancelled: history only, holding links in plain text). Idempotent.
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
