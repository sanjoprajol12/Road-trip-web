import { loadEnv } from '../dist/config/env.js';
import { createQueue } from '../dist/jobs/queue.js';
import { emailJobKey, queueEmail } from '../dist/jobs/email.js';
import { mailText } from '../dist/modules/auth/messages.js';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const env = loadEnv();
if (
  env.NODE_ENV !== 'development' ||
  env.SMTP_HOST !== '127.0.0.1' ||
  env.SMTP_PORT !== 1025 ||
  env.SMTP_SECURE ||
  env.SMTP_USER ||
  env.SMTP_PASSWORD
) {
  throw new Error('Requires local development MailHog without authentication.');
}
const tag = randomUUID();
const to = 'preview-' + tag + '@example.test';
const db = new URL(env.DATABASE_URL);
if (
  db.hostname !== '127.0.0.1' ||
  db.pathname !== '/myridenepal_dev' ||
  !['localhost', '127.0.0.1'].includes(new URL(env.APP_URL).hostname)
)
  throw new Error('Local development only');
async function search() {
  const response = await fetch('http://127.0.0.1:8025/api/v2/search?kind=containing&query=' + tag, {
    redirect: 'error',
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) throw new Error('Local MailHog inbox unavailable.');
  const results = await response.json();
  if (!Array.isArray(results.items)) throw new Error('Unexpected MailHog response.');
  return results.items;
}
await search();
const queue = createQueue(env.DATABASE_URL, { worker: false });
const key = emailJobKey(env.MFA_ENCRYPTION_KEY);
await queue.start();
try {
  const previews = [
    ['passwordReset', '/forgot-password', 'Request a reset link'],
    ['verifyEmail', '/sign-up', 'Create a test account'],
  ];
  for (const [kind, path, label] of previews) {
    const link = new URL(path, env.APP_URL).href;
    const mail = mailText('en', kind, link);
    const note = 'Local preview. ' + label + ' to receive a real one-time link.';
    const subject = '[Preview] ' + mail.subject;
    const html = mail.html
      .replace('<h1 ', '<p style="color:#99304b;font-weight:bold">' + note + '</p><h1 ')
      .replace(/(>)(Verify my email|Choose a new password)(<)/, '$1' + label + '$3');
    const text = note + '\n\n' + mail.text.replace(/Verify my email|Choose a new password/, label);
    await queueEmail(queue, { to, subject, html, text }, key);
  }
  for (let i = 0; i < 30; i++) {
    await delay(1000);
    const items = await search();
    if (
      previews.every(([kind, path]) =>
        items.some(
          (m) =>
            m.Content.Headers.Subject[0] ===
              '[Preview] ' + mailText('en', kind, new URL(path, env.APP_URL).href).subject &&
            m.Content.Body.includes('text/html') &&
            m.Content.Body.includes('text/plain'),
        ),
      )
    ) {
      console.log('Both HTML and plain text previews delivered to http://127.0.0.1:8025');
      break;
    }
    if (i === 29) throw new Error('Check MailHog and the local worker.');
  }
} finally {
  await queue.stop();
}
