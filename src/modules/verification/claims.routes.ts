import { auditLogs } from '../../common/audit/audit.table.js';
import { createHmac, randomUUID } from 'node:crypto';
import { and, eq, desc, inArray, asc } from 'drizzle-orm';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import type { ApiRegistry } from '../../http/api.js';
import { AppError, NotFoundError } from '../../common/errors.js';
import { staffCan } from '../../common/authz/identity.js';
import { recordAudit } from '../../common/audit/audit.js';
import { encrypt, decrypt } from '../auth/crypto.js';
import { limiter } from '../auth/limits.js';
import { verifyPassword, passwordInput, burnPasswordCheck } from '../auth/password.js';
import { users, staffAccounts } from '../auth/auth.tables.js';
import { claims, decisions } from './claims.table.js';

const kind = z.enum(['contributor', 'organizer', 'mechanical', 'medical', 'road_safety']);
const change = z.enum(['approved', 'rejected', 'suspended', 'revoked', 'reinstated']);
const status = z.enum(['pending', 'approved', 'rejected', 'suspended', 'revoked']);
const transitions: Record<string, string[]> = {
  pending: ['approved', 'rejected'],
  approved: ['suspended', 'revoked'],
  suspended: ['reinstated', 'revoked'],
};
const event = z.object({ status: change, reason: z.string().nullable(), createdAt: z.string() });
const item = z.object({
  id: z.uuid(),
  kind,
  status,
  evidence: z.string(),
  createdAt: z.string(),
  history: z.array(event),
});
const path = '/api/v1/me/verification-claims';
const queue = '/api/v1/admin/verification-claims';
const link = '/api/v1/admin/auth/rider-link';
const tag = 'Verification';
const ok = { description: 'Saved', schema: z.object({ data: z.object({ id: z.uuid() }) }) };
const conflict = () => new AppError(409, 'conflict', 'Please refresh and check the current status.');
const denied = () => new AppError(403, 'forbidden', 'You cannot review this claim.');
export function registerClaims(api: ApiRegistry, ctx: AppContext) {
  const { db } = ctx.database;
  const key = (id: string) =>
    createHmac('sha256', ctx.mfaKey)
      .update('verification-evidence:' + id)
      .digest('hex');
  for (const reviewer of [true, false]) {
    api.route({
      method: 'get',
      path: reviewer ? queue : path,
      tag,
      ...(reviewer
        ? { access: 'staff' as const, permission: 'verification.view' as const }
        : { access: 'rider' as const }),
      summary: reviewer ? 'Review verification applications' : 'Read your applications and decisions',
      query: z.object({ offset: z.coerce.number().int().min(0).default(0), status: status.optional() }),
      response: {
        description: 'Applications',
        schema: z.object({ data: z.array(item) }).meta({ id: reviewer ? 'ReviewQueue' : 'MyClaims' }),
      },
      handler: async ({ req, query, res }) => {
        res.set('Cache-Control', 'private, no-store');
        const sensitive = staffCan(req.identity, 'verification.decide_sensitive');
        const rows = await db
          .select()
          .from(claims)
          .where(
            and(
              reviewer ? undefined : eq(claims.userId, req.auth!.accountId),
              reviewer && !sensitive ? eq(claims.kind, 'contributor') : undefined,
              query.status ? eq(claims.status, query.status) : undefined,
            ),
          )
          .orderBy(desc(claims.createdAt), claims.id)
          .limit(25)
          .offset(query.offset);
        const history = rows.length
          ? await db
              .select()
              .from(decisions)
              .where(
                inArray(
                  decisions.claimId,
                  rows.map((r) => r.id),
                ),
              )
              .orderBy(asc(decisions.createdAt))
          : [];
        return {
          data: rows.map((r) =>
            item.parse({
              id: r.id,
              kind: r.kind,
              status: r.status,
              evidence: decrypt(r.evidence, key(r.id)),
              createdAt: r.createdAt.toISOString(),
              history: history
                .filter((d) => d.claimId === r.id)
                .map((d) => ({ status: d.status, reason: d.reason, createdAt: d.createdAt.toISOString() })),
            }),
          ),
        };
      },
    });
  }
  api.route({
    method: 'post',
    path,
    access: 'rider-write',
    tag,
    summary: 'Apply for one verification',
    body: z.strictObject({ kind, evidence: z.string().trim().min(20).max(3000) }),
    response: ok,
    handler: async ({ req, body }) => {
      const id = randomUUID();
      const [row] = await db
        .insert(claims)
        .values({
          id,
          userId: req.auth!.accountId,
          kind: body.kind,
          evidence: encrypt(body.evidence, key(id)),
        })
        .onConflictDoNothing()
        .returning({ id: claims.id });
      if (!row) throw conflict();
      return { data: row };
    },
  });
  api.route({
    method: 'post',
    path: queue + '/:id/decision',
    access: 'staff',
    permission: 'verification.decide',
    tag,
    summary: 'Decide a verification application',
    params: z.object({ id: z.uuid() }),
    body: z
      .strictObject({ status: change, reason: z.string().trim().max(500).optional() })
      .refine(
        (v) => !['rejected', 'suspended', 'revoked'].includes(v.status) || (v.reason?.length ?? 0) >= 10,
      ),
    response: ok,
    handler: async ({ req, body, params: { id } }) => {
      const staffId = req.auth!.accountId;
      await db.transaction(async (tx) => {
        const [staff] = await tx
          .select()
          .from(staffAccounts)
          .where(eq(staffAccounts.id, staffId))
          .for('update');
        const [claim] = await tx.select().from(claims).where(eq(claims.id, id)).for('update');
        if (!claim || !staff) throw new NotFoundError();
        if (
          !staffCan(req.identity, 'verification.view') ||
          (claim.kind !== 'contributor' && !staffCan(req.identity, 'verification.decide_sensitive'))
        )
          throw denied();
        const [rider] = await tx.select({ email: users.email }).from(users).where(eq(users.id, claim.userId));
        const [previousLink] = await tx
          .select({ id: auditLogs.id })
          .from(auditLogs)
          .where(
            and(
              eq(auditLogs.actorId, staffId),
              eq(auditLogs.action, 'staff.rider_linked'),
              eq(auditLogs.subjectId, claim.userId),
            ),
          )
          .limit(1);
        if (previousLink) throw denied();
        if (staff.linkedUserId === claim.userId || staff.email === rider?.email) throw denied();
        if (!transitions[claim.status]?.includes(body.status)) throw conflict();
        await tx
          .update(claims)
          .set({ status: body.status === 'reinstated' ? 'approved' : body.status })
          .where(eq(claims.id, id));
        await tx
          .insert(decisions)
          .values({ staffId, claimId: id, status: body.status, reason: body.reason || null });
        await recordAudit(
          tx,
          {
            actor: { type: 'staff', id: staffId },
            action: 'verification.' + body.status,
            subject: { type: 'claim', id },
          },
          ctx.ipSecret,
        );
      });
      return { data: { id } };
    },
  });
  for (const method of ['post', 'delete'] as const) {
    api.route({
      method,
      path: link,
      access: 'staff-account',
      recentPassword: true,
      tag,
      summary: method === 'post' ? 'Link your rider account' : 'Remove your rider link',
      before: [limiter(ctx, 'rider-link-' + method, 60000, 5, (r) => r.auth!.accountId)],
      body: z.strictObject({ email: z.email().toLowerCase(), password: passwordInput }),
      response: { description: 'Link state', schema: z.object({ data: z.object({ linked: z.boolean() }) }) },
      handler: async ({ req, body }) => {
        if (req.identity.kind !== 'staff' || !req.identity.mfaVerified) throw denied();
        const id = req.auth!.accountId;
        const [user] = await db.select().from(users).where(eq(users.email, body.email));
        if (!user) await burnPasswordCheck(body.password);
        if (!user || !(await verifyPassword(user.passwordHash, body.password)) || user.status !== 'active')
          throw new AppError(403, 'invalid_credentials', 'Check the rider credentials.');
        const linked = method === 'post';
        await db.transaction(async (tx) => {
          const [rider] = await tx.select().from(users).where(eq(users.id, user.id)).for('update');
          if (!rider || rider.passwordHash !== user.passwordHash || rider.status !== 'active')
            throw conflict();
          const [staff] = await tx.select().from(staffAccounts).where(eq(staffAccounts.id, id)).for('update');
          const [existing] = await tx
            .select()
            .from(staffAccounts)
            .where(eq(staffAccounts.linkedUserId, user.id));
          if (!staff || (linked ? existing || staff.linkedUserId : staff.linkedUserId !== user.id))
            throw conflict();
          await tx
            .update(staffAccounts)
            .set({ linkedUserId: linked ? user.id : null })
            .where(eq(staffAccounts.id, id));
          await recordAudit(
            tx,
            {
              actor: { type: 'staff', id },
              action: linked ? 'staff.rider_linked' : 'staff.rider_unlinked',
              subject: { type: 'rider', id: user.id },
            },
            ctx.ipSecret,
          );
        });
        return { data: { linked } };
      },
    });
  }
}
