import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMailer } from '../src/common/mail.js';
import { ensureEmailQueue, queueEmail, workEmails } from '../src/jobs/email.js';
import { createQueue } from '../src/jobs/queue.js';
import { testEnv } from './helpers.js';

// The worker path end to end: the app role queues a job, the worker sends it over SMTP, Mailpit receives it.
const env = testEnv();
const mailpit = process.env.MAILPIT_API_URL ?? 'http://127.0.0.1:8035';
const queue = createQueue(env.DATABASE_URL, { worker: true });
const mailer = createMailer(env);

beforeAll(async () => {
  await queue.start();
  await ensureEmailQueue(queue);
  await workEmails(queue, mailer);
});
afterAll(async () => {
  await queue.stop({ graceful: true, timeout: 5_000 });
  mailer.close();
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
    const id = await queueEmail(queue, { to: 'rider@example.test', subject, text: 'Hello from the queue.' });
    expect(id).toBeTruthy();
    const message = await findMessage(subject);
    expect(message?.To[0]?.Address).toBe('rider@example.test');
  });

  it('refuses an invalid message before it reaches the queue', () => {
    expect(() => queueEmail(queue, { to: 'not-an-email', subject: 's', text: 't' })).toThrow();
  });
});
