import { and, asc, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Request } from 'express';
import { z } from 'zod';
import { auditLogs } from '../../common/audit/audit.table.js';
import type { Identity } from '../../common/authz/identity.js';
import { PERMISSIONS } from '../../common/authz/permissions.js';
import { AppError, NotFoundError } from '../../common/errors.js';
import type { AppContext } from '../../context.js';
import type { ApiRegistry } from '../../http/api.js';
import {
  rolePermissions,
  roles,
  staffAccountRoles,
  staffAccounts,
  staffInvitationRoles,
  staffInvitations,
  users,
} from '../auth/auth.tables.js';
import { randomToken, sha256 } from '../auth/crypto.js';
import { clearStaffMfa, enrolmentUrl, issueEnrolmentToken, lockStaff } from '../auth/enrolment.js';
import { mailText } from '../auth/messages.js';
import { revokeSessions } from '../auth/sessions.js';
import { audit, emailSchema, issueToken, pageMeta, pageQuery } from '../auth/support.js';
import { assertCanGrant, assertNotLastAdmin, notYourself, requirePermission } from './accounts.service.js';

// Staff-side account management (API_DESIGN §5 S1): staff, invitations, roles, riders, audit log.
// Every change and its audit entry commit in one transaction.

type Staff = Extract<Identity, { kind: 'staff' }>;
const actorOf = (req: Request) => req.identity as Staff;
const staffActor = (req: Request) => ({ type: 'staff' as const, id: actorOf(req).staffId });
const idParam = z.object({ id: z.uuid() });
const reason = z.string().trim().min(3).max(500);
const INVITATION_MS = 72 * 60 * 60_000;

const staffRow = z.object({
  id: z.uuid(),
  email: z.string(),
  name: z.string(),
  status: z.enum(['active', 'suspended', 'deactivated']),
  mfaEnrolled: z.boolean(),
  roles: z.array(z.string()),
  createdAt: z.date(),
});
const staffList = z.object({ data: z.array(staffRow) }).meta({ id: 'StaffList' });
const roleList = z
  .object({
    data: z.array(
      z.object({
        id: z.uuid(),
        slug: z.string(),
        name: z.string(),
        isSystem: z.boolean(),
        permissions: z.array(z.string()),
      }),
    ),
  })
  .meta({ id: 'RoleList' });
const riderRow = z.object({
  id: z.uuid(),
  displayName: z.string(),
  username: z.string().nullable(),
  // Present only for staff holding users.emails.view (RK-08).
  email: z.string().optional(),
  emailVerified: z.boolean(),
  status: z.enum(['active', 'suspended', 'deactivated']),
  statusReason: z.string().nullable(),
  createdAt: z.date(),
});
const riderList = z.object({ data: z.array(riderRow), meta: pageMeta }).meta({ id: 'RiderAdminList' });
const auditList = z
  .object({
    data: z.array(
      z.object({
        id: z.number(),
        occurredAt: z.date(),
        actorType: z.string(),
        actorId: z.string().nullable(),
        action: z.string(),
        subjectType: z.string().nullable(),
        subjectId: z.string().nullable(),
        data: z.record(z.string(), z.unknown()),
      }),
    ),
    meta: pageMeta,
  })
  .meta({ id: 'AuditLogList' });
const done = z.object({ data: z.object({ status: z.literal('ok') }) });
const ok = { data: { status: 'ok' as const } };

export function registerAccountAdmin(api: ApiRegistry, ctx: AppContext) {
  const { db } = ctx.database;

  const findStaff = async (id: string) => {
    const [a] = await db.select().from(staffAccounts).where(eq(staffAccounts.id, id));
    if (!a) throw new NotFoundError();
    return a;
  };
  const roleSlugs = async (staffId: string) =>
    (
      await db
        .select({ slug: roles.slug })
        .from(staffAccountRoles)
        .innerJoin(roles, eq(roles.id, staffAccountRoles.roleId))
        .where(eq(staffAccountRoles.staffAccountId, staffId))
    ).map((r) => r.slug);

  // ---- Staff ----

  api.route({
    method: 'get',
    path: '/api/v1/admin/staff',
    access: 'staff',
    permission: 'users.view',
    tag: 'Staff',
    summary: 'Staff accounts with their roles',
    response: { description: 'Staff', schema: staffList },
    handler: async () => {
      const rows = await db.select().from(staffAccounts).orderBy(asc(staffAccounts.name));
      const links = await db
        .select({ staffId: staffAccountRoles.staffAccountId, slug: roles.slug })
        .from(staffAccountRoles)
        .innerJoin(roles, eq(roles.id, staffAccountRoles.roleId));
      return {
        data: rows.map((a) => ({
          ...a,
          mfaEnrolled: a.mfaEnrolledAt !== null,
          roles: links.filter((l) => l.staffId === a.id).map((l) => l.slug),
        })),
      };
    },
  });

  api.route({
    method: 'post',
    path: '/api/v1/admin/staff/invitations',
    access: 'staff',
    permission: 'users.invite',
    recentPassword: true,
    tag: 'Staff',
    summary: 'Invite a staff member by email (72 h, single use). You can only grant what you hold',
    body: z.object({
      email: emailSchema,
      name: z.string().trim().min(2).max(80),
      roleIds: z.array(z.uuid()).max(20).default([]),
    }),
    response: { status: 201, description: 'Invitation sent', schema: done },
    handler: async ({ body, req }) => {
      const actor = actorOf(req);
      await assertCanGrant(db, actor, body.roleIds);
      const [existing] = await db
        .select({ id: staffAccounts.id })
        .from(staffAccounts)
        .where(eq(staffAccounts.email, body.email));
      if (existing) throw new AppError(409, 'conflict', 'A staff account with this email already exists.');
      const token = randomToken();
      await db.transaction(async (tx) => {
        // A new invitation replaces any open one for the same email.
        await tx
          .update(staffInvitations)
          .set({ revokedAt: sql`now()` })
          .where(
            and(
              eq(staffInvitations.email, body.email),
              isNull(staffInvitations.acceptedAt),
              isNull(staffInvitations.revokedAt),
            ),
          );
        const [inv] = await tx
          .insert(staffInvitations)
          .values({
            email: body.email,
            name: body.name,
            tokenHash: sha256(token),
            invitedByStaffId: actor.staffId,
            expiresAt: new Date(Date.now() + INVITATION_MS),
          })
          .returning();
        if (body.roleIds.length)
          await tx
            .insert(staffInvitationRoles)
            .values([...new Set(body.roleIds)].map((roleId) => ({ invitationId: inv!.id, roleId })));
        await audit(tx, ctx, req, {
          actor: staffActor(req),
          action: 'staff.invited',
          subject: { type: 'staff_invitation', id: inv!.id },
          data: { roleIds: body.roleIds },
        });
      });
      const inviter = (await findStaff(actor.staffId)).name;
      await ctx.sendMail({
        to: body.email,
        ...mailText(
          'en',
          'staffInvitation',
          inviter,
          `${ctx.adminUrl}/accept-invitation#token=${encodeURIComponent(token)}`,
        ),
      });
      return ok;
    },
  });

  api.route({
    method: 'patch',
    path: '/api/v1/admin/staff/:id/status',
    access: 'staff',
    permission: 'users.manage_staff',
    recentPassword: true,
    tag: 'Staff',
    summary:
      'Suspend, deactivate or reactivate a staff member (never yourself; never the last administrator)',
    params: idParam,
    body: z.object({ status: z.enum(['active', 'suspended', 'deactivated']), reason }),
    response: { description: 'Changed', schema: done },
    handler: async ({ params, body, req }) => {
      const actor = actorOf(req);
      notYourself(actor, params.id);
      requirePermission(actor, body.status === 'active' ? 'users.activate' : 'users.suspend');
      const before = await findStaff(params.id);
      await db.transaction(async (tx) => {
        if (body.status !== 'active') await assertNotLastAdmin(tx, params.id);
        await tx
          .update(staffAccounts)
          .set({
            status: body.status,
            statusReason: body.status === 'active' ? null : body.reason,
            updatedAt: sql`now()`,
          })
          .where(eq(staffAccounts.id, params.id));
        if (body.status !== 'active') await revokeSessions(tx, 'staff', params.id);
        await audit(tx, ctx, req, {
          actor: staffActor(req),
          action: body.status === 'active' ? 'staff.reactivated' : `staff.${body.status}`,
          subject: { type: 'staff_account', id: params.id },
          data: { from: before.status, to: body.status, reason: body.reason },
        });
      });
      return ok;
    },
  });

  api.route({
    method: 'put',
    path: '/api/v1/admin/staff/:id/roles',
    access: 'staff',
    permission: 'users.roles.manage',
    recentPassword: true,
    tag: 'Staff',
    summary: 'Replace a staff member’s roles (G20). Their sessions end, so the change applies at once',
    params: idParam,
    body: z.object({ roleIds: z.array(z.uuid()).max(20) }),
    response: { description: 'Changed', schema: done },
    handler: async ({ params, body, req }) => {
      const actor = actorOf(req);
      notYourself(actor, params.id);
      requirePermission(actor, 'users.manage_staff');
      await findStaff(params.id);
      const roleIds = [...new Set(body.roleIds)];
      await assertCanGrant(db, actor, roleIds);
      const before = await roleSlugs(params.id);
      await db.transaction(async (tx) => {
        const [adminRole] = await tx.select().from(roles).where(eq(roles.slug, 'admin'));
        if (before.includes('admin') && !roleIds.includes(adminRole!.id)) {
          if (!actor.isAdmin)
            throw new AppError(403, 'forbidden', 'Only administrators can remove the administrator role.');
          await assertNotLastAdmin(tx, params.id);
        }
        await tx.delete(staffAccountRoles).where(eq(staffAccountRoles.staffAccountId, params.id));
        if (roleIds.length)
          await tx
            .insert(staffAccountRoles)
            .values(roleIds.map((roleId) => ({ staffAccountId: params.id, roleId })));
        await revokeSessions(tx, 'staff', params.id);
        const after = roleIds.length
          ? (await tx.select({ slug: roles.slug }).from(roles).where(inArray(roles.id, roleIds))).map(
              (r) => r.slug,
            )
          : [];
        await audit(tx, ctx, req, {
          actor: staffActor(req),
          action: 'staff.roles_changed',
          subject: { type: 'staff_account', id: params.id },
          data: { before, after },
        });
      });
      return ok;
    },
  });

  api.route({
    method: 'post',
    path: '/api/v1/admin/staff/:id/sessions/revoke',
    access: 'staff',
    permission: 'users.sessions.revoke',
    tag: 'Staff',
    summary: 'Sign a staff member out everywhere (P7)',
    params: idParam,
    response: { description: 'Revoked', schema: done },
    handler: async ({ params, req }) => {
      notYourself(actorOf(req), params.id);
      await findStaff(params.id);
      await db.transaction(async (tx) => {
        await revokeSessions(tx, 'staff', params.id);
        await audit(tx, ctx, req, {
          actor: staffActor(req),
          action: 'staff.sessions_revoked',
          subject: { type: 'staff_account', id: params.id },
        });
      });
      return ok;
    },
  });

  api.route({
    method: 'post',
    path: '/api/v1/admin/staff/:id/password-reset',
    access: 'staff',
    permission: 'users.password_reset',
    tag: 'Staff',
    summary: 'Send a staff member a password reset link; the sender never sees or sets the password (P6)',
    params: idParam,
    response: { status: 202, description: 'Link sent', schema: done },
    handler: async ({ params, req }) => {
      const actor = actorOf(req);
      notYourself(actor, params.id);
      requirePermission(actor, 'users.manage_staff');
      const a = await findStaff(params.id);
      if (a.status !== 'active') throw new AppError(422, 'business_rule', 'Reactivate the account first.');
      const token = await issueToken(db, 'staff', a.id, 'password_reset');
      await audit(db, ctx, req, {
        actor: staffActor(req),
        action: 'staff.password_reset_sent',
        subject: { type: 'staff_account', id: a.id },
      });
      await ctx.sendMail({
        to: a.email,
        ...mailText(
          'en',
          'passwordReset',
          `${ctx.adminUrl}/reset-password#token=${encodeURIComponent(token)}`,
        ),
      });
      return ok;
    },
  });

  api.route({
    method: 'post',
    path: '/api/v1/admin/staff/:id/mfa/reset',
    access: 'staff',
    permission: 'users.manage_staff',
    recentPassword: true,
    tag: 'Staff',
    summary:
      'Clear a staff member’s authenticator (lost device), end their sessions, and email them a 15-minute set-up link (active accounts only)',
    params: idParam,
    response: { description: 'Reset', schema: done },
    handler: async ({ params, req }) => {
      notYourself(actorOf(req), params.id);
      await findStaff(params.id);
      const sent = await db.transaction(async (tx) => {
        const a = (await lockStaff(tx, params.id))!;
        await clearStaffMfa(tx, a.id);
        await audit(tx, ctx, req, {
          actor: staffActor(req),
          action: 'staff.mfa_reset',
          subject: { type: 'staff_account', id: a.id },
        });
        // A suspended or deactivated person gets no link; reset again after reactivating them.
        if (a.status !== 'active') return null;
        const token = await issueEnrolmentToken(tx, a.id);
        await audit(tx, ctx, req, {
          actor: staffActor(req),
          action: 'staff.mfa_enrolment_link_issued',
          subject: { type: 'staff_account', id: a.id },
          data: { channel: 'email' },
        });
        return { email: a.email, token };
      });
      if (sent)
        await ctx.sendMail({
          to: sent.email,
          ...mailText('en', 'staffEnrolment', enrolmentUrl(ctx.adminUrl, sent.token)),
        });
      return ok;
    },
  });

  // ---- Roles (read-only in S1; creating and editing roles is the next S1 slice) ----

  api.route({
    method: 'get',
    path: '/api/v1/admin/roles',
    access: 'staff',
    permission: 'users.view',
    tag: 'Roles',
    summary: 'Roles and their permissions (admin holds every permission)',
    response: { description: 'Roles', schema: roleList },
    handler: async () => {
      const rs = await db.select().from(roles).orderBy(asc(roles.slug));
      const ps = await db.select().from(rolePermissions);
      return {
        data: rs.map((r) => ({
          ...r,
          permissions:
            r.slug === 'admin'
              ? [...PERMISSIONS]
              : ps.filter((p) => p.roleId === r.id).map((p) => p.permissionKey),
        })),
      };
    },
  });

  // ---- Riders ----

  api.route({
    method: 'get',
    path: '/api/v1/admin/riders',
    access: 'staff',
    permission: 'users.view',
    tag: 'Riders',
    summary: 'Rider accounts, newest first. Emails only with users.emails.view',
    query: z.object({ ...pageQuery, status: z.enum(['active', 'suspended', 'deactivated']).optional() }),
    response: { description: 'Riders', schema: riderList },
    handler: async ({ query, req }) => {
      const where = query.status ? eq(users.status, query.status) : undefined;
      const [rows, [total]] = await Promise.all([
        db
          .select()
          .from(users)
          .where(where)
          .orderBy(desc(users.createdAt))
          .limit(query.perPage)
          .offset((query.page - 1) * query.perPage),
        db.select({ n: count() }).from(users).where(where),
      ]);
      const actor = actorOf(req);
      const showEmail = actor.isAdmin || actor.permissions.has('users.emails.view');
      return {
        data: rows.map((u) => ({
          ...u,
          email: showEmail ? u.email : undefined,
          emailVerified: u.emailVerifiedAt !== null,
        })),
        meta: { page: query.page, perPage: query.perPage, total: total!.n },
      };
    },
  });

  const riderStatus = (path: 'suspend' | 'reinstate', to: 'suspended' | 'active') =>
    api.route({
      method: 'post',
      path: `/api/v1/admin/riders/:id/${path}`,
      access: 'staff',
      permission: path === 'suspend' ? 'users.suspend' : 'users.activate',
      tag: 'Riders',
      summary:
        path === 'suspend'
          ? 'Suspend a rider with a reason: every session ends, writes are refused (G18)'
          : 'Reinstate a suspended rider',
      params: idParam,
      body: z.object({ reason }),
      response: { description: 'Changed', schema: done },
      handler: async ({ params, body, req }) => {
        await db.transaction(async (tx) => {
          const [u] = await tx.select().from(users).where(eq(users.id, params.id)).for('update');
          if (!u) throw new NotFoundError();
          const from = to === 'suspended' ? 'active' : 'suspended';
          if (u.status !== from) throw new AppError(409, 'invalid_transition', `The account is ${u.status}.`);
          await tx
            .update(users)
            .set({ status: to, statusReason: to === 'active' ? null : body.reason, updatedAt: sql`now()` })
            .where(eq(users.id, u.id));
          if (to === 'suspended') await revokeSessions(tx, 'rider', u.id);
          await audit(tx, ctx, req, {
            actor: staffActor(req),
            action: to === 'suspended' ? 'rider.suspended' : 'rider.reinstated',
            subject: { type: 'user', id: u.id },
            data: { reason: body.reason },
          });
        });
        return ok;
      },
    });
  riderStatus('suspend', 'suspended');
  riderStatus('reinstate', 'active');

  api.route({
    method: 'post',
    path: '/api/v1/admin/riders/:id/sessions/revoke',
    access: 'staff',
    permission: 'users.sessions.revoke',
    tag: 'Riders',
    summary: 'Sign a rider out everywhere (P7)',
    params: idParam,
    response: { description: 'Revoked', schema: done },
    handler: async ({ params, req }) => {
      const [u] = await db.select({ id: users.id }).from(users).where(eq(users.id, params.id));
      if (!u) throw new NotFoundError();
      await db.transaction(async (tx) => {
        await revokeSessions(tx, 'rider', u.id);
        await audit(tx, ctx, req, {
          actor: staffActor(req),
          action: 'rider.sessions_revoked',
          subject: { type: 'user', id: u.id },
        });
      });
      return ok;
    },
  });

  // ---- Audit log ----

  api.route({
    method: 'get',
    path: '/api/v1/admin/audit-logs',
    access: 'staff',
    permission: 'audit.view',
    tag: 'Audit',
    summary: 'Audit log, newest first, filterable by action, subject or actor',
    query: z.object({
      ...pageQuery,
      action: z.string().max(80).optional(),
      subjectType: z.string().max(40).optional(),
      subjectId: z.string().max(80).optional(),
      actorId: z.uuid().optional(),
    }),
    response: { description: 'Entries', schema: auditList },
    handler: async ({ query }) => {
      const where = and(
        query.action ? eq(auditLogs.action, query.action) : undefined,
        query.subjectType ? eq(auditLogs.subjectType, query.subjectType) : undefined,
        query.subjectId ? eq(auditLogs.subjectId, query.subjectId) : undefined,
        query.actorId ? eq(auditLogs.actorId, query.actorId) : undefined,
      );
      const [rows, [total]] = await Promise.all([
        db
          .select()
          .from(auditLogs)
          .where(where)
          .orderBy(desc(auditLogs.id))
          .limit(query.perPage)
          .offset((query.page - 1) * query.perPage),
        db.select({ n: count() }).from(auditLogs).where(where),
      ]);
      return {
        data: rows.map((r) => ({ ...r, data: r.data as Record<string, unknown> })),
        meta: { page: query.page, perPage: query.perPage, total: total!.n },
      };
    },
  });
}
