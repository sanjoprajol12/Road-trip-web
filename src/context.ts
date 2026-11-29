import type { MailMessage } from './common/mail.js';
import type { Database } from './database/client.js';
import type { BreachCheck } from './modules/auth/password.js';

/** Requests allowed per window, per key (API_DESIGN §6). Windows are fixed in auth/limits.ts. */
export interface AuthLimits {
  /** per minute per email + IP */
  login: number;
  /** per hour per IP */
  register: number;
  /** per 10 minutes per email + IP (forgot password, resend confirmation) */
  recovery: number;
  /** per minute per session (MFA codes, password confirmation) */
  secondFactor: number;
}

export const DEFAULT_AUTH_LIMITS: AuthLimits = { login: 5, register: 5, recovery: 5, secondFactor: 5 };

// What route modules need besides the request. Built once in createApp.
export interface AppContext {
  database: Database;
  ipSecret: string;
  mfaKey: string;
  appUrl: string;
  adminUrl: string;
  secureCookies: boolean;
  /** Queues an email for the worker (tests capture it instead). */
  sendMail: (m: MailMessage) => Promise<unknown>;
  breachCheck: BreachCheck;
  limits: AuthLimits;
}
