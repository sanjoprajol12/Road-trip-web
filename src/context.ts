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
  /**
   * per 10 minutes per IP, for each one-time-link endpoint (staff set-up link, invitation acceptance). Their
   * bodies carry no email, so a whole office shares one key; the 256-bit tokens make guessing pointless.
   */
  tokenLink: number;
}

export const DEFAULT_AUTH_LIMITS: AuthLimits = {
  login: 5,
  register: 5,
  recovery: 5,
  secondFactor: 5,
  tokenLink: 30,
};

/** RIDER_EMAIL_VERIFICATION_MODE (env.ts): `local-demo` only ever runs on a local machine. */
export type RiderEmailVerification = 'required' | 'local-demo';

// What route modules need besides the request. Built once in createApp.
export interface AppContext {
  database: Database;
  mediaRoot?: string;
  ipSecret: string;
  rateLimitSecret?: string;
  mfaKey: string;
  appUrl: string;
  adminUrl: string;
  secureCookies: boolean;
  /** Queues an email for the worker (tests capture it instead). */
  sendMail: (m: MailMessage) => Promise<unknown>;
  breachCheck: BreachCheck;
  limits: AuthLimits;
  riderEmailVerification: RiderEmailVerification;
}
