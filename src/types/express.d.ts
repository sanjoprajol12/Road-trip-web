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
        idleExpiresAt: Date;
        absoluteExpiresAt: Date;
        confirmedAt: Date | null;
        mfaVerified: boolean;
        /** Staff only: `enrol` sessions come from an enrolment link and only reach MFA set-up. */
        purpose: 'sign_in' | 'enrol';
      };
    }
  }
}
export {};
