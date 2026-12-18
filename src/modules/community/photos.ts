import { visibleJourney } from '../community/journey.js';
import { and, eq, inArray, count, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import type { ApiRegistry } from '../../http/api.js';
import type { Db } from '../../database/client.js';
import { AppError, NotFoundError } from '../../common/errors.js';
import { encode, upload } from '../media/media.routes.js';
import { limiter } from '../auth/limits.js';
import { reports, reportPhotos as photos } from './community.table.js';
import { roads, segments } from '../roads/roads.table.js';

const params = z.object({ id: z.uuid() });
const ok = { description: 'Updated', schema: z.object({ data: params }) };
const tag = 'Ride photos';
const base = '/api/v1/me/road-reports/:id/photos';
const writable = ['draft', 'correction'];
export const photoInfo = z.object({ id: z.uuid(), alt: z.string(), credit: z.string() });
async function check(tx: Db, id: string, author: string) {
  const [row] = await tx
    .select({ id: reports.id })
    .from(reports)
    .where(and(eq(reports.id, id), eq(reports.authorId, author), inArray(reports.status, writable)))
    .for('update');
  if (!row) throw new NotFoundError();
  await tx
    .update(reports)
    .set({ updatedAt: sql`greatest(now(),${reports.updatedAt}+interval '1 millisecond')` })
    .where(eq(reports.id, id));
}

export function registerPhotos(api: ApiRegistry, ctx: AppContext) {
  const { db } = ctx.database;
  api.route({
    method: 'post',
    path: base,
    params,
    tag,
    access: 'rider-write',
    summary: 'Attach a processed photo to your private draft',
    multipart: true,
    body: z.strictObject({
      alt: z.string().trim().min(1).max(240),
      credit: z.string().trim().min(1).max(150),
    }),
    before: [
      limiter(ctx, 'ride-photo', 60000, 8, (r) => r.auth!.accountId),
      (req, res, next) =>
        upload(req, res, (error: unknown) =>
          next(error ? new AppError(400, 'invalid_image', 'Check the file and fields.') : undefined),
        ),
    ],
    response: ok,
    handler: async ({ req, body, params }) => {
      const { data } = await encode(req.file);
      if (data.length > 1048576) throw new AppError(400, 'invalid_image', 'Choose a smaller photo.');
      return db.transaction(async (tx) => {
        await check(tx, params.id, req.auth!.accountId);
        const [n] = await tx.select({ n: count() }).from(photos).where(eq(photos.reportId, params.id));
        if (n!.n >= 3) throw new AppError(409, 'conflict', 'Maximum three photos.');
        const [row] = await tx
          .insert(photos)
          .values({ ...body, reportId: params.id, webp: data.toString('base64') })
          .returning({ id: photos.id });
        return { data: row! };
      });
    },
  });
  api.route({
    method: 'delete',
    path: base + '/:photo',
    params: params.extend({ photo: z.uuid() }),
    tag,
    access: 'rider-write',
    summary: 'Remove your draft photo',
    response: ok,
    handler: async ({ req, params }) =>
      db.transaction(async (tx) => {
        await check(tx, params.id, req.auth!.accountId);
        const [row] = await tx
          .delete(photos)
          .where(and(eq(photos.reportId, params.id), eq(photos.id, params.photo)))
          .returning({ id: photos.id });
        if (!row) throw new NotFoundError();
        return { data: row };
      }),
  });
  for (const mode of ['me', 'admin', 'public'] as const) {
    api.route({
      method: 'get',
      path: '/api/v1/' + (mode === 'public' ? '' : mode + '/') + 'ride-photos/:id',
      tag,
      params,
      ...(mode === 'admin'
        ? { access: 'staff' as const, permission: 'contributions.moderate' as const }
        : mode === 'public'
          ? { access: 'public' as const }
          : { access: 'rider' as const }),
      summary: 'Read a ride photo within the current visibility scope',
      handler: async ({ req, res, params }) => {
        const [row] = await db
          .select({ webp: photos.webp })
          .from(photos)
          .innerJoin(reports, eq(reports.id, photos.reportId))
          .innerJoin(segments, eq(segments.id, reports.segmentId))
          .innerJoin(roads, eq(roads.id, segments.routeId))
          .where(
            and(
              eq(photos.id, params.id),
              mode === 'me'
                ? eq(reports.authorId, req.auth!.accountId)
                : mode === 'admin'
                  ? inArray(reports.status, ['pending', 'published'])
                  : and(
                      and(visibleJourney(), eq(reports.status, 'published')),
                      eq(roads.published, true),
                      sql`not exists(select 1 from route_segments rs join destinations d on d.id in (rs.origin,rs."end") where rs.route_id=${roads.id} and not d.published)`,
                    ),
            ),
          );
        if (!row) throw new NotFoundError();
        res
          .set('Cache-Control', 'private, no-store')
          .type('image/webp')
          .send(Buffer.from(row.webp, 'base64'));
      },
    });
  }
}
