import { notifyReporters } from './review-notices.js';
import { resolveJourney, visibleJourney } from './journey.js';
import { isNull, or, and, eq, desc, asc, sql, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { requireIndependentReviewer } from '../../common/authz/review.js';
import { AppError, NotFoundError } from '../../common/errors.js';
import { recordAudit } from '../../common/audit/audit.js';
import type { AppContext } from '../../context.js';
import type { ApiRegistry } from '../../http/api.js';
import { users } from '../auth/auth.tables.js';
import { claims } from '../verification/claims.table.js';
import { roads, segments } from '../roads/roads.table.js';
import { roadStore } from '../roads/roads.js';
import { photoInfo } from './photos.js';
import { reportPhotos, flags, notices, reports } from './community.table.js';
const condition = z.enum(['good', 'rough', 'blocked', 'dangerous']);
const state = z.enum(['draft', 'pending', 'published', 'correction', 'rejected']);
const observation = z.string().trim().min(5).max(500).optional();
const experience = z.strictObject({
  observations: z
    .strictObject({
      accommodation: observation,
      fuel: observation,
      mechanic: observation,
      recommendation: observation,
      practical: observation,
      unexpected: observation,
      hindsight: observation,
    })
    .optional(),
  bike: z.string().trim().min(1).max(100),
  cc: z.number().int().positive().max(10000).nullable(),
  days: z.number().int().min(1).max(365),
  expenses: z.number().nonnegative().max(100000000).multipleOf(0.01),
  story: z.string().trim().min(30).max(4000),
  problems: z.string().trim().max(1000),
  lessons: z.string().trim().min(5).max(1000),
});
const input = z.strictObject({
  observed: z.iso.date().refine((day) => day <= new Date().toISOString().slice(0, 10)),
  condition,
  experience: experience.nullable().optional(),
  note: z.string().trim().min(5).max(1500),
});
const edit = input.extend({
  draft: z.boolean().optional(),
  journey: z.array(z.uuid()).max(40).optional(),
  updatedAt: z.iso.datetime().optional(),
});
const item = z
  .object({
    ...input.shape,
    journey: z.array(
      z.object({ id: z.uuid(), from: z.string(), to: z.string(), route: z.string().optional() }),
    ),
    photos: z.array(photoInfo),
    id: z.uuid(),
    segmentId: z.uuid(),
    author: z.string(),
    verified: z.boolean(),
    route: z.string(),
    slug: z.string(),
    status: state,
    reason: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
    supportingRiders: z.number(),
    conflictingRiders: z.number(),
    outdated: z.boolean(),
    openFlags: z.number().optional(),
    dangerFlags: z.number().optional(),
  })
  .meta({ id: 'RoadReport' });
const params = z.object({ id: z.uuid() });
const offset = z.coerce.number().int().min(0).default(0);
const ok = { description: 'Updated', schema: z.object({ data: params }) };
const tag = 'Road reports';
const mine = '/api/v1/me/road-reports',
  queue = '/api/v1/admin/road-reports';
const staff = { access: 'staff', permission: 'contributions.moderate', tag } as const;
export function registerCommunity(api: ApiRegistry, ctx: AppContext) {
  const { db } = ctx.database;
  const store = roadStore(ctx);

  const openCount = sql<number>`(select count(*)::int from road_report_flags f where f.report_id=${reports.id} and f.resolved_at is null)`;
  const urgent = sql<number>`(select count(*)::int from road_report_flags f where f.report_id=${reports.id} and f.resolved_at is null and f.kind='dangerous')`;
  function independent(same: boolean) {
    return sql<number>`(select count(distinct peer.author_id)::int from road_reports peer where peer.status='published' and ${visibleJourney(sql`peer.journey`)} and peer.segment_id=${reports.segmentId} and peer.author_id<>${reports.authorId} and (peer.condition=${reports.condition})=${same} and peer.observed::date between ${reports.observed}::date-30 and ${reports.observed}::date+30)`;
  }
  async function list(filter: ReturnType<typeof and>, start: number, review = false) {
    const rows = await db
      .select({
        report: reports,
        supportingRiders: independent(true),
        conflictingRiders: independent(false),
        ...(review ? { openFlags: openCount, dangerFlags: urgent } : {}),
        author: users.displayName,
        verified: claims.id,
        route: roads.name,
        slug: roads.slug,
        outdated: sql<boolean>`(${reports.observed}::date < current_date - 90 or exists(select 1 from road_reports newer where newer.segment_id=${reports.segmentId} and newer.status='published' and ${visibleJourney(sql`newer.journey`)} and newer.observed>${reports.observed}))`,
      })
      .from(reports)
      .innerJoin(users, eq(reports.authorId, users.id))
      .innerJoin(segments, eq(segments.id, reports.segmentId))
      .innerJoin(roads, eq(roads.id, segments.routeId))
      .leftJoin(
        claims,
        and(eq(claims.userId, users.id), eq(claims.kind, 'contributor'), eq(claims.status, 'approved')),
      )
      .where(filter)
      .orderBy(
        ...(review
          ? [
              desc(sql`(${reports.condition}='dangerous' or ${urgent}>0)`),
              desc(sql`${openCount}>=3`),
              asc(reports.createdAt),
            ]
          : [desc(reports.observed), desc(reports.createdAt)]),
        reports.id,
      )
      .offset(start)
      .limit(25);
    const photos = rows.length
      ? await db
          .select({
            id: reportPhotos.id,
            reportId: reportPhotos.reportId,
            alt: reportPhotos.alt,
            credit: reportPhotos.credit,
          })
          .from(reportPhotos)
          .where(
            inArray(
              reportPhotos.reportId,
              rows.map((x) => x.report.id),
            ),
          )
          .orderBy(reportPhotos.createdAt)
      : [];
    return {
      data: rows.map(({ report, verified, ...rest }) =>
        item.parse({
          ...report,
          photos: photos.filter((x) => x.reportId === report.id),
          ...rest,
          verified: !!verified,
          createdAt: report.createdAt.toISOString(),
          updatedAt: report.updatedAt.toISOString(),
        }),
      ),
    };
  }
  const response = { description: 'Dated road observations', schema: z.object({ data: z.array(item) }) };
  api.route({
    method: 'get',
    path: '/api/v1/routes/:slug/reports',
    access: 'public',
    tag,
    summary: 'Published reports on this route',
    params: z.object({ slug: z.string().max(100) }),
    query: z.object({ offset }),
    response,
    handler: async ({ params, query }) => {
      const route = await store.read(false, params.slug);
      return list(
        and(eq(segments.routeId, route.id), visibleJourney(), eq(reports.status, 'published')),
        query.offset,
      );
    },
  });
  api.route({
    method: 'get',
    path: mine,
    access: 'rider',
    tag,
    summary: 'Your submissions',
    query: z.object({ offset }),
    response,
    handler: ({ req, query }) => list(eq(reports.authorId, req.auth!.accountId), query.offset),
  });
  api.route({
    ...staff,
    method: 'get',
    path: queue,
    summary: 'Pending reports, dangerous first',
    query: z.object({ offset }),
    response,
    handler: ({ query }) =>
      list(
        or(eq(reports.status, 'pending'), and(eq(reports.status, 'published'), sql`${openCount}>0`)),
        query.offset,
        true,
      ),
  });
  api.route({
    method: 'post',
    path: mine,
    access: 'rider-write',
    tag,
    summary: 'Submit a road report for review',
    body: edit.extend({ segmentId: z.uuid() }),
    response: ok,
    handler: async ({ req, body }) => {
      return db.transaction(async (tx) => {
        const journey = await resolveJourney(tx, body.segmentId, body.journey);
        const [created] = await tx
          .insert(reports)
          .values({
            segmentId: body.segmentId,
            condition: body.condition,
            note: body.note,
            observed: body.observed,
            experience: body.experience,
            journey,
            status: body.draft ? 'draft' : 'pending',
            authorId: req.auth!.accountId,
          })
          .returning({ id: reports.id });
        return { data: created! };
      });
    },
  });
  api.route({
    method: 'post',
    path: mine + '/:id/flag',
    params,
    access: 'rider-write',
    tag,
    summary: 'Flag a published observation for independent review',
    body: z.strictObject({ kind: z.enum(['misleading', 'dangerous']) }),
    response: ok,
    handler: async ({ req, params, body }) =>
      db.transaction(async (tx) => {
        const riderId = req.auth!.accountId;
        const [result] = await tx
          .select({ row: reports, slug: roads.slug })
          .from(reports)
          .innerJoin(segments, eq(segments.id, reports.segmentId))
          .innerJoin(roads, eq(roads.id, segments.routeId))
          .where(
            and(
              eq(reports.id, params.id),
              eq(reports.status, 'published'),
              visibleJourney(),
              eq(roads.published, true),
              sql`not exists(select 1 from route_segments rs join destinations d on d.id in (rs.origin,rs."end") where rs.route_id=${roads.id} and not d.published)`,
            ),
          )
          .for('update', { of: reports });
        if (!result || result.row.authorId === riderId) throw new NotFoundError();

        const [created] = await tx
          .insert(flags)
          .values({ reportId: params.id, riderId, kind: body.kind })
          .onConflictDoNothing()
          .returning({ id: flags.id });
        if (!created) throw new AppError(409, 'conflict', 'You already flagged this report.');
        await tx
          .update(reports)
          .set({ updatedAt: sql`greatest(now(),${reports.updatedAt}+interval '1 millisecond')` })
          .where(eq(reports.id, params.id));
        return { data: params };
      }),
  });
  api.route({
    method: 'put',
    path: mine + '/:id',
    access: 'rider-write',
    tag,
    params,
    summary: 'Edit or submit your draft, pending or returned report',
    body: edit,
    response: ok,
    handler: async ({ req, params, body }) => {
      const owner = and(
        eq(reports.id, params.id),
        eq(reports.authorId, req.auth!.accountId),
        inArray(reports.status, ['draft', 'pending', 'correction']),
      );
      const [prior] = await db.select().from(reports).where(owner);
      if (!prior) throw new NotFoundError();
      if (
        (body.draft && prior.status !== 'draft') ||
        (prior.status === 'draft' && !body.updatedAt) ||
        (body.updatedAt && prior.updatedAt.toISOString() !== body.updatedAt)
      )
        throw new AppError(409, 'conflict', 'Reload your latest draft.');
      return db.transaction(async (tx) => {
        const journey = await resolveJourney(
          tx,
          prior.segmentId,
          body.journey ??
            z
              .array(z.object({ id: z.uuid() }))
              .parse(prior.journey)
              .map((x) => x.id),
        );
        const [row] = await tx
          .update(reports)
          .set({
            condition: body.condition,
            note: body.note,
            observed: body.observed,
            experience: body.experience ?? null,
            journey,
            status: body.draft ? 'draft' : 'pending',
            reason: null,
            updatedAt: sql`greatest(now(),${reports.updatedAt}+interval '1 millisecond')`,
          })
          .where(
            and(
              owner,
              sql`date_trunc('milliseconds',${reports.updatedAt})=${prior.updatedAt.toISOString()}::timestamptz`,
            ),
          )
          .returning({ id: reports.id });
        if (!row) throw new AppError(409, 'conflict', 'Reload your latest report.');
        return { data: row };
      });
    },
  });
  api.route({
    method: 'delete',
    path: mine + '/:id',
    params,
    access: 'rider-write',
    tag,
    summary: 'Discard your private draft and its photos',
    response: ok,
    handler: async ({ req, params }) => {
      const [row] = await db
        .delete(reports)
        .where(
          and(
            eq(reports.id, params.id),
            eq(reports.authorId, req.auth!.accountId),
            eq(reports.status, 'draft'),
          ),
        )
        .returning({ id: reports.id });
      if (!row) throw new NotFoundError();
      return { data: params };
    },
  });
  api.route({
    ...staff,
    method: 'post',
    path: queue + '/:id/decision',
    params,
    summary: 'Moderate the version reviewed',
    body: z
      .strictObject({
        status: z.enum(['published', 'rejected', 'correction']),
        photosReviewed: z.boolean().optional(),
        reason: z.string().trim().max(500).optional(),
        updatedAt: z.iso.datetime(),
      })
      .refine((v) => v.status === 'published' || (v.reason?.length ?? 0) >= 10),
    response: ok,
    handler: async ({ req, params, body }) =>
      db.transaction(async (tx) => {
        const staffId = req.auth!.accountId;
        const [row] = await tx.select().from(reports).where(eq(reports.id, params.id)).for('update');
        if (!row) throw new NotFoundError();
        const active = and(eq(flags.reportId, row.id), isNull(flags.resolvedAt));
        const concerns = await tx.select({ id: flags.riderId }).from(flags).where(active);
        if (
          (row.status !== 'pending' && !(row.status === 'published' && concerns.length)) ||
          row.updatedAt.toISOString() !== body.updatedAt
        )
          throw new AppError(409, 'conflict', 'Review the latest version.');
        await requireIndependentReviewer(
          tx,
          staffId,
          row.authorId,
          concerns.map((c) => c.id),
        );
        if (body.status === 'published' && !body.photosReviewed) {
          const [photo] = await tx
            .select({ id: reportPhotos.id })
            .from(reportPhotos)
            .where(eq(reportPhotos.reportId, row.id))
            .limit(1);
          if (photo)
            throw new AppError(400, 'photo_review_required', 'Review all attached photos before publishing.');
        }
        if (concerns.length) {
          await tx.update(flags).set({ resolvedAt: new Date() }).where(active);
          await notifyReporters(tx, concerns, 'report_flag', row.id, body.status);
        }
        await tx
          .update(reports)
          .set({
            status: body.status,
            reason: body.status === 'published' ? null : body.reason,
            updatedAt: new Date(),
          })
          .where(eq(reports.id, row.id));
        await tx
          .insert(notices)
          .values({ userId: row.authorId, kind: 'report', status: body.status, subjectId: row.id });
        await recordAudit(
          tx,
          {
            actor: { type: 'staff', id: staffId },
            action: 'report.' + body.status,
            subject: { type: 'road_report', id: row.id },
          },
          ctx.ipSecret,
        );
        return { data: params };
      }),
  });
  api.route({
    method: 'get',
    path: '/api/v1/me/notifications',
    access: 'rider',
    tag: 'Notifications',
    summary: 'Read your notifications',
    query: z.object({ offset }),
    response: {
      description: 'Your inbox',
      schema: z
        .object({
          data: z.array(
            z.object({
              id: z.uuid(),
              kind: z.string(),
              status: z.string(),
              seen: z.boolean(),
              subjectId: z.uuid(),
              createdAt: z.string(),
            }),
          ),
        })
        .meta({ id: 'Inbox' }),
    },
    handler: async ({ req, query }) => ({
      data: (
        await db
          .select()
          .from(notices)
          .where(eq(notices.userId, req.auth!.accountId))
          .orderBy(desc(notices.createdAt), notices.id)
          .offset(query.offset)
          .limit(25)
      ).map((n) => ({ ...n, createdAt: n.createdAt.toISOString() })),
    }),
  });
  api.route({
    method: 'post',
    path: '/api/v1/me/notifications/:id/read',
    access: 'rider',
    tag: 'Notifications',
    summary: 'Mark one notification read',
    params,
    response: ok,
    handler: async ({ req, params }) => {
      const [row] = await db
        .update(notices)
        .set({ seen: true })
        .where(and(eq(notices.id, params.id), eq(notices.userId, req.auth!.accountId)))
        .returning({ id: notices.id });
      if (!row) throw new NotFoundError();
      return { data: row };
    },
  });
}
