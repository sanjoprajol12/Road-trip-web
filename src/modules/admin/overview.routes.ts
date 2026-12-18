import { serviceReviewFilter } from '../community/service-notes.routes.js';
import { and, eq, sql, count, isNull, countDistinct } from 'drizzle-orm';
import { z } from 'zod';
import type { ApiRegistry } from '../../http/api.js';
import type { AppContext } from '../../context.js';
import { staffCan } from '../../common/authz/identity.js';
import { flags, reports, serviceNotes } from '../community/community.table.js';
import { claims } from '../verification/claims.table.js';
import { places } from '../places/places.table.js';
import { media } from '../media/media.table.js';
import { messages } from '../content/content.table.js';

const metric = z.number().int().nonnegative().optional();
const overview = z
  .object({
    reports: metric,
    serviceNotes: metric,
    flagged: metric,
    received: metric,
    previous: metric,
    experiences: metric,
    claims: metric,
    places: metric,
    media: metric,
    messages: metric,
  })
  .meta({ id: 'StaffOverview' });

export function registerOverview(api: ApiRegistry, ctx: AppContext) {
  api.route({
    method: 'get',
    path: '/api/v1/admin/overview',
    tag: 'Administration',
    access: 'staff',
    permission: 'overview.view',
    summary: 'Count visible staff work queues',
    response: { description: 'Authorized counts only', schema: z.object({ data: overview }) },
    handler: async ({ req, res }) => {
      res.set('Cache-Control', 'private, no-store');
      const staff = req.identity;
      const db = ctx.database.db;
      const data: z.infer<typeof overview> = {};
      if (staffCan(staff, 'contributions.moderate')) {
        const [row] = await db
          .select({
            pending: sql<number>`count(*) filter(where ${reports.status}='pending')::int`,
            previous: sql<number>`count(*) filter(where ${reports.createdAt}>=now()-interval '14 days' and ${reports.createdAt}<now()-interval '7 days')::int`,
            experiences: sql<number>`count(*) filter(where ${reports.status}='published' and ${reports.experience} is not null)::int`,
            received: sql<number>`count(*) filter(where ${reports.createdAt}>=now()-interval '7 days')::int`,
          })
          .from(reports)
          .where(sql`${reports.status}<>'draft'`);
        data.reports = row!.pending;
        data.serviceNotes = (
          await db.select({ n: count() }).from(serviceNotes).where(serviceReviewFilter)
        )[0]!.n;
        data.previous = row!.previous;
        data.experiences = row!.experiences;
        data.received = row!.received;
        data.flagged = (
          await db
            .select({ n: countDistinct(flags.reportId) })
            .from(flags)
            .where(isNull(flags.resolvedAt))
        )[0]!.n;
      }
      if (staffCan(staff, 'verification.view'))
        data.claims = (
          await db
            .select({ n: count() })
            .from(claims)
            .where(
              and(
                eq(claims.status, 'pending'),
                staffCan(staff, 'verification.decide_sensitive') ? undefined : eq(claims.kind, 'contributor'),
              ),
            )
        )[0]!.n;
      if (staffCan(staff, 'places.review'))
        data.places = (
          await db.select({ n: count() }).from(places).where(eq(places.status, 'pending'))
        )[0]!.n;
      if (staffCan(staff, 'media.manage'))
        data.media = (await db.select({ n: count() }).from(media).where(eq(media.approved, false)))[0]!.n;
      if (staffCan(staff, 'contact.view'))
        data.messages = (
          await db.select({ n: count() }).from(messages).where(eq(messages.status, 'new'))
        )[0]!.n;
      return { data };
    },
  });
}
