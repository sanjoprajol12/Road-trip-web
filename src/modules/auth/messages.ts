// Email texts (Q-17, decided 2026-11-29): English is the default, Nepali the second language. Every text a
// person reads lives in a catalogue keyed by locale, never inline in a service. The Nepali catalogue is filled
// by a human translator; until a key exists there, the English text is sent. Nothing is machine-translated,
// and nothing a rider wrote is ever translated.

export type Locale = 'en' | 'ne';
export const LOCALES: readonly Locale[] = ['en', 'ne'];

import { emailLayout } from './email-layout.js';
type Mail = ReturnType<typeof emailLayout>;

const en = {
  verifyEmail: (link: string) =>
    emailLayout(
      'Confirm your email address',
      [
        'Welcome to My Ride Nepal! Confirm your email within 24 hours to finish setting up your rider account.',
        'If you didn’t create an account, you can ignore this email.',
      ],
      { label: 'Verify my email', link },
    ),
  alreadyRegistered: (link: string) =>
    emailLayout(
      'Someone tried to register with your email address',
      [
        'You already have a My Ride Nepal account. Sign in with your existing password or choose a new one using the link below.',
        'If you didn’t try to register, you can ignore this email. Your password hasn’t changed.',
      ],
      { label: 'Reset my password', link },
    ),
  passwordReset: (link: string) =>
    emailLayout(
      'Reset your password',
      [
        'We received a request to reset your My Ride Nepal password. This link works once and expires in 30 minutes.',
        'If you didn’t request a reset, you can ignore this email. Your password stays the same.',
      ],
      { label: 'Choose a new password', link },
    ),
  passwordChanged: () =>
    emailLayout('Your password was changed', [
      'Your My Ride Nepal password has changed. We signed you out on every device.',
      'If you didn’t make this change, reset your password immediately and contact us.',
    ]),
  staffInvitation: (inviter: string, link: string) =>
    emailLayout(
      'You have been invited to the My Ride Nepal staff portal',
      [
        `${inviter} invited you to join the My Ride Nepal staff portal. Accept your invitation within 72 hours.`,
        'Have your authenticator app ready. You’ll choose a password and set up two-step verification on the same screen.',
      ],
      { label: 'Accept invitation', link },
    ),
  staffEnrolment: (link: string) =>
    emailLayout(
      'Set up two-step verification for the staff portal',
      [
        'An administrator reset two-step verification on your staff account. We signed you out on every device. Use this one-time link within 15 minutes to reconnect your authenticator app.',
        'If the link expires, ask your administrator for another one. If you didn’t expect this change, contact your administrator immediately.',
      ],
      { label: 'Set up authenticator', link },
    ),
};

type Catalogue = typeof en;
const catalogues: Record<Locale, Partial<Catalogue>> = {
  en,
  ne: {},
};

export function mailText<K extends keyof Catalogue>(
  locale: Locale,
  key: K,
  ...args: Parameters<Catalogue[K]>
): Mail {
  const fn = (catalogues[locale][key] ?? en[key]) as (...a: Parameters<Catalogue[K]>) => Mail;
  return fn(...args);
}
