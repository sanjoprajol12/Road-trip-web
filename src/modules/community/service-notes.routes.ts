import { notifyReporters } from './review-notices.js';
import { and, or, isNull, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import type { ApiRegistry } from '../../http/api.js';
import { AppError, NotFoundError } from '../../common/errors.js';
import { requireIndependentReviewer } from '../../common/authz/review.js';
import { recordAudit } from '../../common/audit/audit.js';
import { services } from '../roads/roads.table.js';
import { destinations } from '../destinations/destinations.table.js';
import { serviceFlags, notices, serviceNotes as notes } from './community.table.js';

const tag = 'Service observations';
const mine = '/api/v1/me/service-observations';
const queue = '/api/v1/admin/service-observations';
const params = z.object({ id: z.uuid() });
const query = z.object({ offset: z.coerce.number().int().min(0).default(0) });
const input = z.strictObject({
  observed: z.iso.date().refine((day) => day <= new Date().toISOString().slice(0, 10)),
  note: z.string().trim().min(5).max(1000),
});
const entry = z
  .object({ id: z.uuid(), observed: z.string(), note: z.string() })
  .meta({ id: 'PublicServiceObservation' });
const record = entry
  .extend({
    openFlags: z.number().optional(),
    dangerFlags: z.number().optional(),
    serviceId: z.uuid().nullable(),
    serviceName: z.string(),
    status: z.enum(['pending', 'correction', 'rejected', 'published']),
    reason: z.string().nullable(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'ServiceObservation' });
const ok = { description: 'Saved', schema: z.object({ data: params }) };
const staff = { access: 'staff', permission: 'contributions.moderate', tag } as const;
const changed = () => new AppError(409, 'conflict', 'Reload the observation before continuing.');
const stamp = sql`greatest(now(),${notes.updatedAt}+interval '1 millisecond')`;

const active = sql`${serviceFlags.observationId}=${notes.id} and ${serviceFlags.resolvedAt} is null`;
const openFlags = sql<number>`(select count(*)::int from ${serviceFlags} where ${active})`;
const dangerFlags = sql<number>`(select count(*)::int from ${serviceFlags} where ${active} and ${serviceFlags.kind}='dangerous')`;
export const serviceReviewFilter = or(
  eq(notes.status, 'pending'),
  and(eq(notes.status, 'published'), sql`${openFlags}>0`),
);

export function registerServiceNotes(api: ApiRegistry, ctx: AppContext) {
  const { db } = ctx.database;
  async function available(tx: Pick<typeof db, 'select'>, id: string) {
    const [service] = await tx
      .select({ name: services.name })
      .from(services)
      .innerJoin(destinations, eq(services.destinationId, destinations.id))
      .where(and(eq(services.id, id), eq(destinations.published, true)))
      .for('share');
    if (!service) throw new NotFoundError();
    return service.name;
  }
  api.route({
    method: 'get',
    path: '/api/v1/services/:id/observations',
    tag,
    access: 'public',
    summary: 'Published dated observations for a listed service',
    params,
    query,
    response: { description: 'Rider observations', schema: z.object({ data: z.array(entry) }) },
    handler: async ({ params, query }) => ({
      data: await db
        .select({ id: notes.id, observed: notes.observed, note: notes.note })
        .from(notes)
        .innerJoin(services, eq(notes.serviceId, services.id))
        .innerJoin(destinations, eq(services.destinationId, destinations.id))
        .where(
          and(
            eq(notes.serviceId, params.id),
            eq(notes.status, 'published'),
            eq(destinations.published, true),
          ),
        )
        .orderBy(desc(notes.observed), desc(notes.createdAt), desc(notes.id))
        .limit(10)
        .offset(query.offset),
    }),
  });
  api.route({
    method: 'post',
    path: mine + '/:id/flag',
    tag,
    access: 'rider-write',
    summary: 'Flag a published service observation',
    params,
    response: ok,
    body: z.strictObject({ kind: z.enum(['dangerous', 'misleading']) }),
    handler: async ({ req, params, body }) =>
      db.transaction(async (tx) => {
        const riderId = req.auth!.accountId;
        const [row] = await tx
          .select()
          .from(notes)
          .where(and(eq(notes.id, params.id), eq(notes.status, 'published')))
          .for('update');
        if (!row?.serviceId || row.authorId === riderId) throw new NotFoundError();
        await available(tx, row.serviceId);
        const [flag] = await tx
          .insert(serviceFlags)
          .values({ observationId: row.id, riderId, kind: body.kind })
          .onConflictDoNothing()
          .returning({ id: serviceFlags.id });
        if (!flag) throw new AppError(409, 'conflict', 'This observation has already been flagged by you.');
        await tx.update(notes).set({ updatedAt: stamp }).where(eq(notes.id, row.id));
        return { data: params };
      }),
  });
  for (const admin of [true, false]) {
    api.route({
      method: 'get',
      ...(admin ? staff : { tag, access: 'rider' as const }),
      path: admin ? queue : mine,
      query,
      summary: admin ? 'Review pending and flagged service observations' : 'Read my service observations',
      response: { description: 'Service observations', schema: z.object({ data: z.array(record) }) },
      handler: async ({ req, query, res }) => {
        res.set('Cache-Control', 'private, no-store');
        const rows = await db
          .select({
            ...(admin ? { openFlags, dangerFlags } : {}),
            id: notes.id,
            serviceId: notes.serviceId,
            serviceName: notes.serviceName,
            observed: notes.observed,
            note: notes.note,
            status: notes.status,
            reason: notes.reason,
            updatedAt: notes.updatedAt,
          })
          .from(notes)
          .where(admin ? serviceReviewFilter : eq(notes.authorId, req.auth!.accountId))
          .orderBy(
            ...(admin
              ? [desc(sql`(${dangerFlags}>0 or ${openFlags}>=3)`), desc(openFlags), asc(notes.createdAt)]
              : [desc(notes.createdAt)]),
            notes.id,
          )
          .limit(10)
          .offset(query.offset);
        return { data: rows.map((row) => record.parse({ ...row, updatedAt: row.updatedAt.toISOString() })) };
      },
    });
  }
  api.route({
    method: 'post',
    path: mine,
    tag,
    access: 'rider-write',
    summary: 'Submit a dated service observation',
    body: input.extend({ serviceId: z.uuid() }),
    response: ok,
    handler: async ({ req, body }) =>
      db.transaction(async (tx) => {
        const serviceName = await available(tx, body.serviceId);
        const [row] = await tx
          .insert(notes)
          .values({ ...body, serviceName, authorId: req.auth!.accountId })
          .returning({ id: notes.id });
        return { data: row! };
      }),
  });
  api.route({
    method: 'put',
    path: mine + '/:id',
    tag,
    access: 'rider-write',
    summary: 'Revise a pending or returned service observation',
    params,
    body: input.extend({ updatedAt: z.iso.datetime() }),
    response: ok,
    handler: async ({ req, body, params }) =>
      db.transaction(async (tx) => {
        const [row] = await tx
          .select()
          .from(notes)
          .where(
            and(
              eq(notes.id, params.id),
              eq(notes.authorId, req.auth!.accountId),
              inArray(notes.status, ['pending', 'correction']),
            ),
          )
          .for('update');
        if (!row?.serviceId) throw new NotFoundError();
        if (row.updatedAt.toISOString() !== body.updatedAt) throw changed();
        await available(tx, row.serviceId);
        await tx
          .update(notes)
          .set({
            observed: body.observed,
            note: body.note,
            reason: null,
            status: 'pending',
            updatedAt: stamp,
          })
          .where(eq(notes.id, row.id));
        return { data: params };
      }),
  });
  api.route({
    ...staff,
    method: 'post',
    path: queue + '/:id/decision',
    summary: 'Decide the reviewed version of a service observation',
    params,
    response: ok,
    body: z
      .strictObject({
        status: z.enum(['published', 'correction', 'rejected']),
        updatedAt: z.iso.datetime(),
        reason: z.string().trim().max(500).optional(),
      })
      .refine((b) => b.status === 'published' || (b.reason?.length ?? 0) >= 10),
    handler: async ({ req, body, params }) =>
      db.transaction(async (tx) => {
        const staffId = req.auth!.accountId;
        const [row] = await tx.select().from(notes).where(eq(notes.id, params.id)).for('update');
        if (!row) throw new NotFoundError();
        const unresolved = and(eq(serviceFlags.observationId, row.id), isNull(serviceFlags.resolvedAt));
        const reporters = await tx.select({ id: serviceFlags.riderId }).from(serviceFlags).where(unresolved);
        if (
          (row.status !== 'pending' && !(row.status === 'published' && reporters.length)) ||
          row.updatedAt.toISOString() !== body.updatedAt
        )
          throw changed();
        await requireIndependentReviewer(
          tx,
          staffId,
          row.authorId,
          reporters.map((r) => r.id),
        );
        if (reporters.length) {
          await tx.update(serviceFlags).set({ resolvedAt: new Date() }).where(unresolved);
          await notifyReporters(tx, reporters, 'service_flag', row.id, body.status);
        }
        if (body.status !== 'rejected') {
          if (!row.serviceId) throw changed();
          await available(tx, row.serviceId);
        }
        await tx
          .update(notes)
          .set({
            status: body.status,
            reason: body.status === 'published' ? null : body.reason,
            updatedAt: stamp,
          })
          .where(eq(notes.id, row.id));
        await tx
          .insert(notices)
          .values({ userId: row.authorId, kind: 'service', subjectId: row.id, status: body.status });
        await recordAudit(
          tx,
          {
            actor: { type: 'staff', id: staffId },
            action: 'service_observation.' + body.status,
            subject: { type: 'service_observation', id: row.id },
          },
          ctx.ipSecret,
        );
        return { data: params };
      }),
  });
}
