import type { Identity } from '../common/authz/identity.js';
import type { Audience } from '../modules/auth/sessions.js';

declare global {
  namespace Express {
    interface Request {
      identity: Identity;
      /** The current session, when the request carries a valid one for its audience. */
      auth?: {
        audience: Audience;
        accountId: string;
        sessionId: string;
        csrfToken: string;
        absoluteExpiresAt: Date;
        confirmedAt: Date | null;
        mfaVerified: boolean;
      };
    }
  }
}
export {};
