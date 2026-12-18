import { expect, it } from 'vitest';
import { mailText } from '../src/modules/auth/messages.js';
import { sealEmail, openEmail } from '../src/jobs/email.js';

it('preserves account links in both formats through encrypted queue delivery', () => {
  const link = 'https://example.test/verify-email#token=example';
  const key = 'ab'.repeat(32);
  for (const mail of [
    mailText('en', 'verifyEmail', link),
    mailText('en', 'passwordReset', link),
    mailText('en', 'alreadyRegistered', link),
    mailText('en', 'staffInvitation', '<b>A & B</b>', link),
    mailText('en', 'staffEnrolment', link),
  ]) {
    const job = sealEmail({ ...mail, to: 'test@example.test' }, key);
    expect(JSON.stringify(job)).not.toContain(link);
    const result = openEmail(job, key);
    expect(result.html).toContain('href="' + link + '"');
    expect(result.text).toContain(link);
    expect(result.html).not.toContain('<b>A');
  }
  expect(mailText('en', 'passwordChanged').html).not.toContain('href=');
  expect(() => mailText('en', 'verifyEmail', 'javascript:void(0)')).toThrow();
});
