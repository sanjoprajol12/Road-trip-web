import type { Permission } from './permissions.js';

// Who is making the request. Set by the session middleware (src/modules/auth/sessions.ts).
// Riders and staff are separate identities (Q-02): a request is never both.
export type Identity =
  | { kind: 'guest' }
  | { kind: 'rider'; userId: string; emailVerified: boolean; active: boolean }
  | {
      kind: 'staff';
      staffId: string;
      isAdmin: boolean;
      permissions: ReadonlySet<Permission>;
      /** False until the second factor is checked; only `staff-account` routes accept such a session. */
      mfaVerified: boolean;
    };

export const GUEST: Identity = { kind: 'guest' };

// `admin` holds every permission, including ones added later (SECURITY_ARCHITECTURE §3.4).
export function staffCan(identity: Identity, permission: Permission): boolean {
  return (
    identity.kind === 'staff' &&
    identity.mfaVerified &&
    (identity.isAdmin || identity.permissions.has(permission))
  );
}
