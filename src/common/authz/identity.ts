import type { Permission } from './permissions.js';

// Who is making the request. Set by the session middleware (stage S1); until then every request is a guest.
// Riders and staff are separate identities (Q-02): a request is never both.
export type Identity =
  | { kind: 'guest' }
  | { kind: 'rider'; userId: string; emailVerified: boolean; active: boolean }
  | { kind: 'staff'; staffId: string; isAdmin: boolean; permissions: ReadonlySet<Permission> };

export const GUEST: Identity = { kind: 'guest' };

// `admin` holds every permission, including ones added later (SECURITY_ARCHITECTURE §3.4).
export function staffCan(identity: Identity, permission: Permission): boolean {
  return identity.kind === 'staff' && (identity.isAdmin || identity.permissions.has(permission));
}
