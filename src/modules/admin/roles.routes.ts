import { randomBytes } from 'node:crypto';
import { and, asc, count, eq, gt, isNull, ne, sql } from 'drizzle-orm';
import type { Request } from 'express';
import { z } from 'zod';
import type { Identity } from '../../common/authz/identity.js';
import {
  isPermission,
  moduleOf,
  PERMISSION_MODULES,
  PERMISSIONS,
  type Permission,
} from '../../common/authz/permissions.js';
import { AppError, NotFoundError } from '../../common/errors.js';
import type { AppContext } from '../../context.js';
import type { Db } from '../../database/client.js';
import type { ApiRegistry } from '../../http/api.js';
import {
  rolePermissions,
  roles,
  staffAccountRoles,
  staffInvitationRoles,
  staffInvitations,
} from '../auth/auth.tables.js';
import { audit } from '../auth/support.js';
import { assertCanManageRole } from './accounts.service.js';

// Roles and the permission catalogue (P2, S1.3a). Owner decisions F1 and S1.3a (2026-11-30):
// - reads and writes all need `roles.manage`; writes also need a recent password;
// - nobody builds, edits or deletes a role around a permission they do not hold (administrators hold all);
// - `admin` is fixed (it holds every permission in code); built-in roles and assigned roles are never deleted;
// - permissions are read from the database on every request (sessions.ts), so a change applies at the
//   holder's next request and no session ends;
// - every change and its audit entry (before and after) commit in one transaction.

type Staff = Extract<Identity, { kind: 'staff' }>;
const actorOf = (req: Request) => req.identity as Staff;
const staffActor = (req: Request) => ({ type: 'staff' as const, id: actorOf(req).staffId });
const idParam = z.object({ id: z.uuid() });
const permissionKey = z.enum(PERMISSIONS);

const role = z
  .object({
    id: z.uuid(),
    slug: z.string(),
    name: z.string(),
    /** Built in (admin, moderator): never deleted. `admin` is also never edited. */
    isSystem: z.boolean(),
    permissions: z.array(permissionKey),
    /** Staff accounts holding the role. A role someone holds cannot be deleted. */
    staffCount: z.number().int(),
  })
  .meta({ id: 'Role' });
const roleList = z.object({ data: z.array(role) }).meta({ id: 'RoleList' });
const roleOne = z.object({ data: role }).meta({ id: 'RoleOne' });
const catalogue = z
  .object({
    data: z.array(z.object({ module: z.enum(PERMISSION_MODULES), permissions: z.array(permissionKey) })),
  })
  .meta({ id: 'PermissionCatalogue' });
const done = z.object({ data: z.object({ status: z.literal('ok') }) });

const name = z.string().trim().min(2).max(60);
const permissionSet = z
  .array(permissionKey)
  .max(PERMISSIONS.length)
  .transform((keys) => [...new Set(keys)].sort());

const SLUG = /^[a-z][a-z0-9_]{1,39}$/;
/**
 * The stable id of a new role, from its name: "Content team" → `content_team`. A name with no Latin letters
 * or digits (a Nepali name, for example) gets `role_` and 8 random hex characters. Renaming keeps the slug.
 */
export function slugFor(roleName: string): string {
  let s = roleName
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (/^[0-9]/.test(s)) s = `role_${s}`;
  s = s.slice(0, 40).replace(/_+$/, '');
  return SLUG.test(s) ? s : `role_${randomBytes(4).toString('hex')}`;
}

const isUniqueViolation = (err: unknown) => (err as { cause?: { code?: string } }).cause?.code === '23505';
const isForeignKeyViolation = (err: unknown) =>
  (err as { cause?: { code?: string } }).cause?.code === '23503';

const nameTaken = () =>
  new AppError(409, 'conflict', 'Some fields need attention.', {
    name: ['A role with this name already exists.'],
  });
const builtIn = (message: string) => new AppError(409, 'role_built_in', message);

export function registerRoleAdmin(api: ApiRegistry, ctx: AppContext) {
  const { db } = ctx.database;

  /** Keys stored for a role. Keys no longer in the registry are ignored, as in sessions.ts. */
  const keysOf = async (tx: Db, roleId: string): Promise<Permission[]> =>
    (
      await tx
        .select({ key: rolePermissions.permissionKey })
        .from(rolePermissions)
        .where(eq(rolePermissions.roleId, roleId))
    )
      .map((r) => r.key)
      .filter(isPermission)
      .sort();

  const staffCountOf = async (tx: Db, roleId: string) =>
    (await tx.select({ n: count() }).from(staffAccountRoles).where(eq(staffAccountRoles.roleId, roleId)))[0]!
      .n;

  /** Refuses a display name another role already uses (case-insensitive). */
  const assertNameFree = async (tx: Db, roleName: string, exceptId?: string) => {
    const [clash] = await tx
      .select({ id: roles.id })
      .from(roles)
      .where(
        and(sql`lower(${roles.name}) = lower(${roleName})`, exceptId ? ne(roles.id, exceptId) : undefined),
      );
    if (clash) throw nameTaken();
  };

  /** Locks the role row for the rest of the transaction, so edits and deletes of one role queue up. */
  const lockRole = async (tx: Db, id: string) => {
    const [r] = await tx.select().from(roles).where(eq(roles.id, id)).for('update');
    if (!r) throw new NotFoundError();
    return r;
  };

  // ---- Reads ----

  api.route({
    method: 'get',
    path: '/api/v1/admin/permissions',
    access: 'staff',
    permission: 'roles.manage',
    tag: 'Roles',
    summary: 'The permission catalogue: every registry key, grouped by module (for the role editor)',
    response: { description: 'Permissions by module', schema: catalogue },
    handler: () => ({
      data: PERMISSION_MODULES.map((module) => ({
        module,
        permissions: PERMISSIONS.filter((k) => moduleOf(k) === module),
      })),
    }),
  });

  api.route({
    method: 'get',
    path: '/api/v1/admin/roles',
    access: 'staff',
    permission: 'roles.manage',
    tag: 'Roles',
    summary: 'Roles with their permissions and how many staff hold each (admin holds every permission)',
    response: { description: 'Roles', schema: roleList },
    handler: async () => {
      const [rs, ps, holders] = await Promise.all([
        db.select().from(roles).orderBy(asc(roles.name)),
        db.select().from(rolePermissions),
        db
          .select({ roleId: staffAccountRoles.roleId, n: count() })
          .from(staffAccountRoles)
          .groupBy(staffAccountRoles.roleId),
      ]);
      return {
        data: rs.map((r) => ({
          ...r,
          permissions:
            r.slug === 'admin'
              ? [...PERMISSIONS]
              : ps
                  .filter((p) => p.roleId === r.id)
                  .map((p) => p.permissionKey)
                  .filter(isPermission)
                  .sort(),
          staffCount: holders.find((h) => h.roleId === r.id)?.n ?? 0,
        })),
      };
    },
  });

  // ---- Changes ----

  api.route({
    method: 'post',
    path: '/api/v1/admin/roles',
    access: 'staff',
    permission: 'roles.manage',
    recentPassword: true,
    tag: 'Roles',
    summary:
      'Create a role. Its slug comes from the name. You can only include permissions you hold (privilege escalation guard)',
    body: z.object({ name, permissions: permissionSet }),
    response: { status: 201, description: 'Created', schema: roleOne },
    handler: async ({ body, req }) => {
      assertCanManageRole(actorOf(req), body.permissions);
      const slug = slugFor(body.name);
      try {
        const created = await db.transaction(async (tx) => {
          await assertNameFree(tx, body.name);
          const [r] = await tx.insert(roles).values({ slug, name: body.name }).returning();
          if (body.permissions.length)
            await tx
              .insert(rolePermissions)
              .values(body.permissions.map((permissionKey) => ({ roleId: r!.id, permissionKey })));
          await audit(tx, ctx, req, {
            actor: staffActor(req),
            action: 'role.created',
            subject: { type: 'role', id: r!.id },
            data: { slug, name: body.name, permissions: body.permissions },
          });
          return r!;
        });
        return { data: { ...created, permissions: body.permissions, staffCount: 0 } };
      } catch (err) {
        // The slug is unique: two names can lead to the same slug ("Content team", "content-team").
        if (isUniqueViolation(err)) throw nameTaken();
        throw err;
      }
    },
  });

  api.route({
    method: 'patch',
    path: '/api/v1/admin/roles/:id',
    access: 'staff',
    permission: 'roles.manage',
    recentPassword: true,
    tag: 'Roles',
    summary:
      'Rename a role or replace its permissions (never admin). Applies at each holder’s next request; no session ends',
    params: idParam,
    body: z
      .object({ name: name.optional(), permissions: permissionSet.optional() })
      .refine((b) => b.name !== undefined || b.permissions !== undefined, {
        message: 'Send a name, permissions or both.',
      }),
    response: { description: 'Changed', schema: roleOne },
    handler: async ({ params, body, req }) => {
      const actor = actorOf(req);
      const result = await db.transaction(async (tx) => {
        const r = await lockRole(tx, params.id);
        if (r.slug === 'admin')
          throw builtIn('The administrator role holds every permission and cannot be changed.');
        const before = await keysOf(tx, r.id);
        const after = body.permissions ?? before;
        assertCanManageRole(actor, new Set([...before, ...after]));
        const newName = body.name ?? r.name;
        if (newName !== r.name) await assertNameFree(tx, newName, r.id);

        const changes: Record<string, unknown> = {};
        if (newName !== r.name) {
          await tx.update(roles).set({ name: newName }).where(eq(roles.id, r.id));
          changes.name = { before: r.name, after: newName };
        }
        if (before.join() !== after.join()) {
          await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, r.id));
          if (after.length)
            await tx
              .insert(rolePermissions)
              .values(after.map((permissionKey) => ({ roleId: r.id, permissionKey })));
          changes.permissions = {
            before,
            after,
            added: after.filter((k) => !before.includes(k)),
            removed: before.filter((k) => !after.includes(k)),
          };
        }
        // Nothing changed: nothing to record.
        if (Object.keys(changes).length)
          await audit(tx, ctx, req, {
            actor: staffActor(req),
            action: 'role.updated',
            subject: { type: 'role', id: r.id },
            data: { slug: r.slug, ...changes },
          });
        return { ...r, name: newName, permissions: after, staffCount: await staffCountOf(tx, r.id) };
      });
      return { data: result };
    },
  });

  api.route({
    method: 'delete',
    path: '/api/v1/admin/roles/:id',
    access: 'staff',
    permission: 'roles.manage',
    recentPassword: true,
    tag: 'Roles',
    summary:
      'Delete a role nobody holds and no open invitation offers. Built-in roles (admin, moderator) are never deleted',
    params: idParam,
    response: { description: 'Deleted', schema: done },
    handler: async ({ params, req }) => {
      const actor = actorOf(req);
      try {
        await db.transaction(async (tx) => {
          const r = await lockRole(tx, params.id);
          if (r.isSystem) throw builtIn('Built-in roles cannot be deleted.');
          const keys = await keysOf(tx, r.id);
          assertCanManageRole(actor, keys);
          const holders = await staffCountOf(tx, r.id);
          const [{ n: invited }] = (await tx
            .select({ n: count() })
            .from(staffInvitationRoles)
            .innerJoin(staffInvitations, eq(staffInvitations.id, staffInvitationRoles.invitationId))
            .where(
              and(
                eq(staffInvitationRoles.roleId, r.id),
                isNull(staffInvitations.acceptedAt),
                isNull(staffInvitations.revokedAt),
                gt(staffInvitations.expiresAt, sql`now()`),
              ),
            )) as [{ n: number }];
          if (holders || invited)
            throw new AppError(
              409,
              'role_in_use',
              holders
                ? 'Staff members hold this role. Give them other roles first.'
                : 'An open invitation offers this role. Wait until it is accepted or expires.',
            );
          await tx.delete(roles).where(eq(roles.id, r.id));
          await audit(tx, ctx, req, {
            actor: staffActor(req),
            action: 'role.deleted',
            subject: { type: 'role', id: r.id },
            data: { slug: r.slug, name: r.name, permissions: keys },
          });
        });
      } catch (err) {
        // A staff account given the role between the check and the delete (the foreign key restricts it).
        if (isForeignKeyViolation(err))
          throw new AppError(
            409,
            'role_in_use',
            'Staff members hold this role. Give them other roles first.',
          );
        throw err;
      }
      return { data: { status: 'ok' as const } };
    },
  });
}
