import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMailer } from '../src/common/mail.js';
import { sql } from 'drizzle-orm';
import { createDatabase } from '../src/database/client.js';
import {
  EMAIL_QUEUE,
  emailJobKey,
  ensureEmailQueue,
  openEmail,
  queueEmail,
  sealEmail,
  deliverEmails,
  sanitizeMailError,
  sealPlainEmailJobs,
  workEmails,
} from '../src/jobs/email.js';
import { encrypt } from '../src/modules/auth/crypto.js';
import { createQueue } from '../src/jobs/queue.js';
import { flipBit, testEnv } from './helpers.js';

// The worker path end to end: the app role queues a job, the worker sends it over SMTP, Mailpit receives it.
const env = testEnv();
const mailpit = process.env.MAILPIT_API_URL ?? 'http://127.0.0.1:8035';
const queue = createQueue(env.DATABASE_URL, { worker: true });
const mailer = createMailer(env);
const key = emailJobKey(env.MFA_ENCRYPTION_KEY);
const { db, pool } = createDatabase(env.DATABASE_URL);

beforeAll(async () => {
  await queue.start();
  await ensureEmailQueue(queue);
  await workEmails(queue, mailer, key);
});
afterAll(async () => {
  await queue.stop({ graceful: true, timeout: 5_000 });
  mailer.close();
  await pool.end();
});

async function findMessage(subject: string): Promise<{ To: { Address: string }[] } | undefined> {
  for (let i = 0; i < 40; i++) {
    const res = await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`subject:"${subject}"`)}`);
    const body = (await res.json()) as { messages: { To: { Address: string }[] }[] };
    if (body.messages.length) return body.messages[0];
    await new Promise((r) => setTimeout(r, 250));
  }
  return undefined;
}

describe('email queue (TD-13, TD-16)', () => {
  it('delivers a queued email through the worker', async () => {
    const subject = `Queue test ${randomUUID()}`;
    const id = await queueEmail(
      queue,
      { to: 'rider@example.test', subject, text: 'Hello from the queue.' },
      key,
    );
    expect(id).toBeTruthy();
    const message = await findMessage(subject);
    expect(message?.To[0]?.Address).toBe('rider@example.test');
  });

  it('refuses an invalid message before it reaches the queue', () => {
    expect(() => queueEmail(queue, { to: 'not-an-email', subject: 's', text: 't' }, key)).toThrow();
  });

  const jobData = async (id: string) =>
    (
      await db.execute<{ data: unknown; state: string }>(
        sql`select data, state from pgboss.job where id = ${id}`,
      )
    ).rows[0];

  it('stores only ciphertext: no address, subject, text or link in the job table', async () => {
    const link = `http://localhost:5274/enrol#token=${randomUUID()}`;
    const m = {
      to: 'secret-recipient@example.test',
      subject: `Sealed ${randomUUID()}`,
      text: `Set up: ${link}`,
    };
    // Delayed, so the running worker leaves it in the table for this check.
    const id = await queue.send(EMAIL_QUEUE, sealEmail(m, key), { startAfter: 3600 });
    const row = await jobData(id!);
    expect(Object.keys(row!.data as object).sort()).toEqual(['sealed', 'v']);
    const stored = JSON.stringify(row);
    for (const part of [m.to, m.subject, link, 'Set up']) expect(stored).not.toContain(part);
    expect(openEmail(row!.data, key)).toEqual(m);
    await queue.deleteJob(EMAIL_QUEUE, id!);
  });

  it('refuses a wrong key or an altered job without revealing the message', () => {
    const m = { to: 'a@example.test', subject: 'Hidden subject', text: 'hidden text with a link' };
    const job = sealEmail(m, key);
    const other = emailJobKey('ab'.repeat(32));
    expect(other).not.toBe(key);
    expect(key).not.toBe(env.MFA_ENCRYPTION_KEY); // derived, never the TOTP key itself
    const attempts = [
      () => openEmail(job, other),
      () => openEmail({ ...job, sealed: flipBit(job.sealed, 'data') }, key),
      () => openEmail({ ...job, sealed: flipBit(job.sealed, 'tag') }, key),
      () => openEmail({ v: 1, sealed: encrypt('not json: hidden text', key) }, key),
    ];
    for (const attempt of attempts) {
      let error: unknown;
      try {
        attempt();
      } catch (e) {
        error = e;
      }
      expect(String(error)).toContain('could not be decrypted');
      expect(String(error)).not.toMatch(/hidden|a@example/);
    }
  });

  it('still delivers an email queued in plain text before encryption (backward compatible)', async () => {
    const subject = `Plain legacy ${randomUUID()}`;
    await queue.send(EMAIL_QUEUE, { to: 'legacy@example.test', subject, text: 'Queued before session 13.' });
    const message = await findMessage(subject);
    expect(message?.To[0]?.Address).toBe('legacy@example.test');
  });

  it('seals waiting plain jobs and deletes finished plain ones at worker start-up', async () => {
    const plain = { to: 'waiting@example.test', subject: `Waiting ${randomUUID()}`, text: 'link #token=abc' };
    const waiting = await queue.send(EMAIL_QUEUE, plain, { startAfter: 3600 });
    const finished = await queue.send(
      EMAIL_QUEUE,
      { ...plain, subject: `Done ${randomUUID()}` },
      { startAfter: 3600 },
    );
    await db.execute(
      sql`update pgboss.job set state = 'completed', completed_on = now() where id = ${finished}`,
    );

    const result = await sealPlainEmailJobs(db, key);
    expect(result.sealed).toBeGreaterThanOrEqual(1);
    expect(result.deleted).toBeGreaterThanOrEqual(1);
    const row = await jobData(waiting!);
    expect(JSON.stringify(row!.data)).not.toContain('waiting@example.test');
    expect(openEmail(row!.data, key)).toEqual(plain);
    expect(await jobData(finished!)).toBeUndefined();
    expect(await sealPlainEmailJobs(db, key)).toMatchObject({ sealed: 0 }); // idempotent
    await queue.deleteJob(EMAIL_QUEUE, waiting!);
  });

  it('stores a send failure without the recipient, the server reply or the message (pg-boss output)', async () => {
    // Shaped like nodemailer's "all recipients were rejected" error (smtp-connection).
    const smtp = Object.assign(
      new Error(
        "Can't send mail - all recipients were rejected: 550 5.1.1 <victim@example.test>: unknown user",
      ),
      {
        code: 'EENVELOPE',
        responseCode: 550,
        command: 'RCPT TO',
        response: '550 5.1.1 <victim@example.test>: unknown user',
        rejected: ['victim@example.test'],
        recipient: 'victim@example.test',
      },
    );
    const m = { to: 'victim@example.test', subject: 'Set up', text: 'link #token=secret-token-value' };
    const handler = deliverEmails({ send: async () => Promise.reject(smtp) }, key);
    const error = (await handler([{ data: sealEmail(m, key) }]).then(
      () => undefined,
      (e: unknown) => e,
    )) as Error;
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe('email delivery failed (code EENVELOPE, smtp 550, stage RCPT TO)');
    // pg-boss keeps every own property of the error (serialize-error): mimic that and check it all.
    const stored = JSON.stringify({ ...error, name: error.name, message: error.message, stack: error.stack });
    for (const secret of ['victim@example.test', 'unknown user', 'secret-token-value', 'Set up'])
      expect(stored).not.toContain(secret);

    // Connection failures keep their code; odd values never pass through.
    expect(
      sanitizeMailError(Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:25'), { code: 'ECONNECTION' }))
        .message,
    ).toBe('email delivery failed (code ECONNECTION, smtp none, stage none)');
    expect(sanitizeMailError({ code: 'a@b.c', command: '<x@y>' }).message).toBe(
      'email delivery failed (code unknown, smtp none, stage none)',
    );
    expect(sanitizeMailError(undefined).message).toContain('code unknown');
  });

  it('still delivers through the handler when sending succeeds', async () => {
    const sent: unknown[] = [];
    const m = { to: 'ok@example.test', subject: 'Hello', text: 'Body' };
    await deliverEmails(
      {
        send: async (x) => {
          sent.push(x);
          return {} as never;
        },
      },
      key,
    )([{ data: sealEmail(m, key) }]);
    expect(sent).toEqual([m]);
  });
});
