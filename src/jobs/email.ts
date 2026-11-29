import { z } from 'zod';
import type { MailMessage, createMailer } from '../common/mail.js';
import type { Queue } from './queue.js';

export const EMAIL_QUEUE = 'email.send';

const message = z.object({ to: z.email(), subject: z.string().min(1).max(200), text: z.string().min(1) });

export async function ensureEmailQueue(queue: Queue) {
  await queue.createQueue(EMAIL_QUEUE, { retryLimit: 5, retryDelay: 30, retryBackoff: true });
}

/** Called by API code: the email is sent later by the worker, so a slow mail server never slows a request. */
export function queueEmail(queue: Queue, m: MailMessage) {
  return queue.send(EMAIL_QUEUE, message.parse(m));
}

export function workEmails(queue: Queue, mailer: ReturnType<typeof createMailer>) {
  return queue.work<MailMessage>(EMAIL_QUEUE, async (jobs) => {
    for (const job of jobs) await mailer.send(message.parse(job.data));
  });
}
