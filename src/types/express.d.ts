import type { Identity } from '../common/authz/identity.js';

declare global {
  namespace Express {
    interface Request {
      identity: Identity;
    }
  }
}
export {};
