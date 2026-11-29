// Email texts (Q-17, decided 2026-11-29): English is the default, Nepali the second language. Every text a
// person reads lives in a catalogue keyed by locale, never inline in a service. The Nepali catalogue is filled
// by a human translator; until a key exists there, the English text is sent. Nothing is machine-translated,
// and nothing a rider wrote is ever translated.

export type Locale = 'en' | 'ne';
export const LOCALES: readonly Locale[] = ['en', 'ne'];

interface Mail {
  subject: string;
  text: string;
}

const en = {
  verifyEmail: (link: string): Mail => ({
    subject: 'Confirm your email address',
    text: `Welcome to My Ride Nepal.\n\nConfirm your email address within 24 hours:\n${link}\n\nIf you did not create an account, ignore this email.`,
  }),
  alreadyRegistered: (link: string): Mail => ({
    subject: 'Someone tried to register with your email address',
    text: `Someone tried to create a My Ride Nepal account with this email address, which already has one.\n\nIf it was you, sign in instead. If you forgot your password, reset it here:\n${link}\n\nIf it was not you, you can ignore this email.`,
  }),
  passwordReset: (link: string): Mail => ({
    subject: 'Reset your password',
    text: `Use this link within 30 minutes to choose a new password. It works once.\n${link}\n\nIf you did not ask for this, ignore this email; your password stays the same.`,
  }),
  passwordChanged: (): Mail => ({
    subject: 'Your password was changed',
    text: 'The password of your My Ride Nepal account was just changed, and every device was signed out.\n\nIf you did not do this, reset your password now and contact us.',
  }),
  staffInvitation: (inviter: string, link: string): Mail => ({
    subject: 'You have been invited to the My Ride Nepal staff portal',
    text: `${inviter} invited you to the My Ride Nepal staff portal.\n\nAccept within 72 hours and choose your password:\n${link}\n\nYou will set up an authenticator app at your first sign-in.`,
  }),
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
