import { eq, inArray, sql } from 'drizzle-orm';
import type { Identity } from '../../common/authz/identity.js';
import { AppError } from '../../common/errors.js';
import type { Db } from '../../database/client.js';
import { rolePermissions, roles } from '../auth/auth.tables.js';

type Staff = Extract<Identity, { kind: 'staff' }>;

// Rules that are not just "has permission" (SECURITY_ARCHITECTURE §3.5), enforced here, tested at the API.

export const notYourself = (actor: Staff, targetId: string) => {
  if (actor.staffId === targetId)
    throw new AppError(422, 'business_rule', 'You cannot do this to your own account.');
};

export function requirePermission(actor: Staff, permission: Parameters<Staff['permissions']['has']>[0]) {
  if (!actor.isAdmin && !actor.permissions.has(permission))
    throw new AppError(403, 'forbidden', 'You do not have permission to do this.');
}

/**
 * Nobody grants a permission they lack; only administrators grant `admin` (P2).
 * Call it inside the transaction that stores the grant (S1.3a-P10b, defect D-1): it takes a KEY SHARE lock on
 * the roles, so a concurrent role deletion or edit (which lock the role FOR UPDATE) waits for this grant, or
 * this grant waits and then sees the role gone (400) or its new permissions. Without it, a role deleted
 * between the check and the insert made the insert fail on the foreign key (500).
 */
export async function assertCanGrant(db: Db, actor: Staff, roleIds: string[]) {
  if (!roleIds.length) return;
  const found = await db
    .select({ id: roles.id, slug: roles.slug })
    .from(roles)
    .where(inArray(roles.id, roleIds))
    .for('key share');
  if (found.length !== new Set(roleIds).size)
    throw new AppError(400, 'validation_failed', 'Some fields need attention.', {
      roleIds: ['Unknown role.'],
    });
  if (actor.isAdmin) return;
  if (found.some((r) => r.slug === 'admin'))
    throw new AppError(403, 'forbidden', 'Only administrators can grant the administrator role.');
  const keys = await db
    .select({ key: rolePermissions.permissionKey })
    .from(rolePermissions)
    .where(inArray(rolePermissions.roleId, roleIds));
  if (keys.some((k) => !actor.permissions.has(k.key as never)))
    throw new AppError(403, 'forbidden', 'You cannot grant a permission you do not hold.');
}

/**
 * Nobody builds, edits or deletes a role around a permission they do not hold (SECURITY_ARCHITECTURE §3.5;
 * owner decision S1.3a, 2026-11-30). Pass every key the role holds before and after the change, so a
 * non-administrator can neither add a permission they lack nor remove one from someone else's role.
 */
export function assertCanManageRole(actor: Staff, keys: Iterable<string>) {
  if (actor.isAdmin) return;
  for (const key of keys)
    if (!actor.permissions.has(key as never))
      throw new AppError(
        403,
        'forbidden',
        'You can only create, change or delete roles made of permissions you hold.',
      );
}

/**
 * Call inside the transaction, before changing an administrator's roles or status. Locks the admin role row
 * (one mutex for every admin-affecting change), then counts active administrators with a fresh snapshot, so
 * two concurrent changes cannot both remove "the other" last administrator (G16, P8).
 */
export async function assertNotLastAdmin(tx: Db, targetId: string) {
  await tx.select({ id: roles.id }).from(roles).where(eq(roles.slug, 'admin')).for('update');
  const { rows } = await tx.execute<{ id: string }>(sql`
    select sa.id from staff_accounts sa
    join staff_account_roles sar on sar.staff_account_id = sa.id
    join roles r on r.id = sar.role_id
    where r.slug = 'admin' and sa.status = 'active'`);
  if (rows.length <= 1 && rows.some((r) => r.id === targetId))
    throw new AppError(
      422,
      'business_rule',
      'The last active administrator must keep the role and stay active.',
    );
}
