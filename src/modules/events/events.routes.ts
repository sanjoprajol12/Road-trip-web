import { eq, and, or, sql, asc, desc, inArray, count } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../../database/client.js';
import type { ApiRegistry } from '../../http/api.js';
import type { AppContext } from '../../context.js';
import { AppError, NotFoundError } from '../../common/errors.js';
import { recordAudit } from '../../common/audit/audit.js';
import { users } from '../auth/auth.tables.js';
import { notices } from '../community/community.table.js';
import { claims } from '../verification/claims.table.js';
import { events as e, participants as p } from './events.table.js';

import { roads } from '../roads/roads.table.js';

// Match the public route directory, including visibility of every segment endpoint.
const visibleRoute = and(
  eq(roads.published, true),
  sql`(select bool_and(origin.published and destination.published)
     from route_segments as segment
     join destinations as origin on origin.id = segment.origin
     join destinations as destination on destination.id = segment.end
     where segment.route_id = ${roads.id})`,
);
const params = z.object({ id: z.uuid() });
const form = z.strictObject({
  name: z.string().trim().min(3).max(120),
  description: z.string().trim().min(10).max(2000),
  meeting: z.string().trim().min(3).max(200),
  starts: z.iso.datetime(),
  capacity: z.number().int().min(1).max(500),
  private: z.boolean(),
  approval: z.boolean(),
  routeId: z.uuid().optional(),
});
const participant = z.enum([
  'invited',
  'pending',
  'approved',
  'waitlisted',
  'declined',
  'cancelled',
  'attended',
  'absent',
]);
const event = z
  .object({
    ...form.omit({ routeId: true }).shape,
    route: z.object({ slug: z.string(), name: z.string() }).nullable(),
    id: z.uuid(),
    status: z.enum(['draft', 'published', 'postponed', 'completed', 'cancelled']),
    announcement: z.string().nullable(),
    host: z.boolean(),
    joined: participant.nullable(),
    approved: z.number(),
  })
  .meta({ id: 'RideEvent' });
const path = '/api/v1/events',
  mine = '/api/v1/me/events',
  admin = '/api/v1/admin/events';
const tag = 'Events';
const ok = { description: 'Saved', schema: z.object({ data: params }) };
const write = { tag, access: 'rider-write' } as const;
const conflict = () => new AppError(409, 'conflict', 'This event has changed.');
async function organizer(db: Db, id: string) {
  const [claim] = await db
    .select({ id: claims.id })
    .from(claims)
    .where(and(eq(claims.userId, id), eq(claims.kind, 'organizer'), eq(claims.status, 'approved')))
    .for('share');
  if (!claim) throw new AppError(403, 'forbidden', 'An approved organizer claim is required.');
}
async function locked(db: Db, id: string) {
  const [row] = await db.select().from(e).where(eq(e.id, id)).for('update');
  if (!row) throw new NotFoundError();
  return row;
}
async function requireVisibleRoute(db: Db, routeId: string) {
  const [route] = await db
    .select({ id: roads.id })
    .from(roads)
    .where(and(eq(roads.id, routeId), visibleRoute))
    .for('share');
  if (!route) throw new NotFoundError();
}
async function capacity(db: Db, row: typeof e.$inferSelect) {
  const [n] = await db
    .select({ n: count() })
    .from(p)
    .where(and(eq(p.eventId, row.id), eq(p.status, 'approved')));
  return (n?.n ?? 0) < row.capacity ? 'approved' : 'waitlisted';
}
async function notify(db: Db, id: string, status: string, who?: string) {
  const ids = who
    ? [{ userId: who }]
    : await db
        .select({ userId: p.userId })
        .from(p)
        .where(
          and(
            eq(p.eventId, id),
            inArray(p.status, ['invited', 'pending', 'approved', 'waitlisted', 'attended', 'absent']),
          ),
        );
  if (ids.length)
    await db
      .insert(notices)
      .values(ids.map(({ userId }) => ({ userId, kind: 'event', status, subjectId: id })));
}
export function registerEvents(api: ApiRegistry, ctx: AppContext) {
  const { db } = ctx.database;
  for (const mode of ['public', 'mine', 'staff'] as const) {
    api.route({
      method: 'get',
      tag,
      path: mode === 'public' ? path : mode === 'mine' ? mine : admin,
      ...(mode === 'staff'
        ? { access: 'staff' as const, permission: 'events.view' as const }
        : { access: mode === 'mine' ? ('rider' as const) : ('public' as const) }),
      query: z.object({ offset: z.coerce.number().int().min(0).default(0) }),
      summary: 'List accessible events',
      response: { description: 'Events', schema: z.object({ data: z.array(event) }) },
      handler: async ({ req, query }) => {
        const id = req.identity.kind === 'rider' ? req.identity.userId : null;
        const rows = await db
          .select({
            event: e,
            joined: p.status,
            route: { slug: roads.slug, name: roads.name },
            total: sql<number>`(select count(*)::integer from event_participants t where t.event_id=${e.id} and t.status in ('approved','attended','absent'))`,
          })
          .from(e)
          .leftJoin(roads, and(eq(roads.id, e.routeId), visibleRoute))
          .leftJoin(p, and(eq(p.eventId, e.id), id ? eq(p.userId, id) : sql`false`))
          .where(
            mode === 'public'
              ? and(
                  eq(e.private, false),
                  inArray(e.status, ['published', 'postponed']),
                  sql`${e.starts}>now()`,
                )
              : mode === 'mine'
                ? or(
                    eq(e.hostId, id!),
                    inArray(p.status, ['invited', 'pending', 'approved', 'waitlisted', 'attended', 'absent']),
                  )
                : undefined,
          )
          .orderBy(mode === 'public' ? asc(e.starts) : desc(e.starts), e.id)
          .limit(25)
          .offset(query.offset);
        return {
          data: rows.map((r) =>
            event.parse({
              ...r.event,
              route: r.route,
              starts: r.event.starts.toISOString(),
              joined: r.joined,
              host: r.event.hostId === id,
              approved: r.total,
            }),
          ),
        };
      },
    });
  }
  api.route({
    ...write,
    method: 'post',
    path: mine,
    body: form,
    summary: 'Create an organizer draft',
    response: ok,
    handler: async ({ req, body }) =>
      db.transaction(async (tx) => {
        const hostId = req.auth!.accountId;
        await organizer(tx, hostId);
        if (Date.parse(body.starts) <= Date.now()) throw conflict();
        if (body.routeId) await requireVisibleRoute(tx, body.routeId);
        const [row] = await tx
          .insert(e)
          .values({ ...body, starts: new Date(body.starts), hostId })
          .returning({ id: e.id });
        return { data: row! };
      }),
  });
  api.route({
    ...write,
    method: 'put',
    path: mine + '/:id/route',
    params,
    body: z.strictObject({ routeId: z.uuid().nullable() }),
    summary: 'Change or remove the route attached to an event',
    response: ok,
    handler: async ({ req, body, params }) =>
      db.transaction(async (tx) => {
        const row = await locked(tx, params.id);
        if (row.hostId !== req.auth!.accountId) throw new NotFoundError();
        await organizer(tx, row.hostId);
        if (row.starts.getTime() <= Date.now() || !['draft', 'published', 'postponed'].includes(row.status)) {
          throw conflict();
        }
        if (body.routeId) await requireVisibleRoute(tx, body.routeId);
        if (row.routeId !== body.routeId) {
          await tx.update(e).set({ routeId: body.routeId }).where(eq(e.id, row.id));
          if (row.status !== 'draft') await notify(tx, row.id, 'route-changed');
        }
        return { data: params };
      }),
  });
  api.route({
    ...write,
    method: 'post',
    path: mine + '/:id/status',
    params,
    summary: 'Manage your event and notify participants',
    body: z.strictObject({
      action: z.enum(['publish', 'postpone', 'cancel', 'complete', 'announce']),
      message: z.string().trim().max(1000).optional(),
      starts: z.iso.datetime().optional(),
    }),
    response: ok,
    handler: async ({ req, body, params }) =>
      db.transaction(async (tx) => {
        const row = await locked(tx, params.id);
        if (row.hostId !== req.auth!.accountId) throw new NotFoundError();
        await organizer(tx, row.hostId);
        if (['completed', 'cancelled'].includes(row.status)) throw conflict();
        const starts = body.starts ? new Date(body.starts) : row.starts;
        const action = body.action;
        if (
          action === 'publish' &&
          (!['draft', 'postponed'].includes(row.status) || starts.getTime() <= Date.now())
        )
          throw conflict();
        if (
          action === 'postpone' &&
          (row.status !== 'published' || !body.starts || starts.getTime() <= Date.now())
        )
          throw conflict();
        if (action === 'announce' && (!body.message || row.status === 'draft')) throw conflict();
        if (action === 'complete' && (row.status !== 'published' || row.starts.getTime() > Date.now()))
          throw conflict();
        const status =
          action === 'announce'
            ? row.status
            : (
                {
                  publish: 'published',
                  postpone: 'postponed',
                  cancel: 'cancelled',
                  complete: 'completed',
                } as const
              )[action];
        await tx
          .update(e)
          .set({
            status,
            starts: action === 'postpone' || action === 'publish' ? starts : row.starts,
            announcement: body.message || row.announcement,
          })
          .where(eq(e.id, row.id));
        await notify(tx, row.id, action === 'announce' ? 'announcement' : status);
        return { data: params };
      }),
  });
  api.route({
    ...write,
    method: 'post',
    path: mine + '/:id/participation',
    params,
    summary: 'Join, accept, decline or leave',
    body: z.strictObject({ action: z.enum(['join', 'decline', 'leave']) }),
    response: ok,
    handler: async ({ req, body, params }) =>
      db.transaction(async (tx) => {
        const userId = req.auth!.accountId;
        const row = await locked(tx, params.id);
        const [current] = await tx
          .select()
          .from(p)
          .where(and(eq(p.eventId, row.id), eq(p.userId, userId)));
        if ((row.private && !current) || row.status === 'draft') throw new NotFoundError();
        if (
          row.hostId === userId ||
          row.starts.getTime() <= Date.now() ||
          (row.status !== 'published' && !(body.action === 'leave' && row.status === 'postponed'))
        )
          throw conflict();
        if (body.action === 'join') {
          if (
            (current && !['invited', 'declined', 'cancelled'].includes(current.status)) ||
            (row.private && current?.status !== 'invited')
          )
            throw conflict();
          const status = row.approval && current?.status !== 'invited' ? 'pending' : await capacity(tx, row);
          const change = { status, queuedAt: new Date() };
          await tx
            .insert(p)
            .values({ userId, eventId: row.id, ...change })
            .onConflictDoUpdate({ target: [p.eventId, p.userId], set: change });
        } else {
          if (
            !current ||
            (body.action === 'decline'
              ? current.status !== 'invited'
              : !['approved', 'waitlisted', 'pending'].includes(current.status))
          )
            throw conflict();
          await tx
            .update(p)
            .set({ status: body.action === 'decline' ? 'declined' : 'cancelled' })
            .where(eq(p.id, current.id));
          if (current.status === 'approved') {
            const [first] = await tx
              .select()
              .from(p)
              .where(and(eq(p.eventId, row.id), eq(p.status, 'waitlisted')))
              .orderBy(p.queuedAt, p.id)
              .limit(1);
            if (first) {
              await tx.update(p).set({ status: 'approved' }).where(eq(p.id, first.id));
              await notify(tx, row.id, 'approved', first.userId);
            }
          }
        }
        return { data: params };
      }),
  });
  api.route({
    method: 'get',
    access: 'rider',
    tag,
    path: mine + '/:id/participants',
    params,
    summary: 'Read your event roster',
    response: {
      description: 'Participants',
      schema: z
        .object({ data: z.array(z.object({ id: z.uuid(), name: z.string(), status: participant })) })
        .meta({ id: 'EventRoster' }),
    },
    handler: async ({ req, params }) => {
      const [host] = await db
        .select({ id: e.id })
        .from(e)
        .where(and(eq(e.id, params.id), eq(e.hostId, req.auth!.accountId)));
      if (!host) throw new NotFoundError();
      const list = await db
        .select({ id: p.id, name: users.displayName, status: p.status })
        .from(p)
        .innerJoin(users, eq(users.id, p.userId))
        .where(eq(p.eventId, params.id))
        .orderBy(p.queuedAt, p.id);
      return { data: list.map((v) => ({ ...v, status: participant.parse(v.status) })) };
    },
  });
  api.route({
    ...write,
    method: 'post',
    path: mine + '/:id/participants',
    params,
    summary: 'Invite, decide a request or record attendance',
    body: z.discriminatedUnion('action', [
      z.strictObject({
        action: z.literal('invite'),
        username: z.string().trim().toLowerCase().min(3).max(30),
      }),
      z.strictObject({ action: z.enum(['approve', 'decline', 'attended', 'absent']), id: z.uuid() }),
    ]),
    response: ok,
    handler: async ({ req, body, params }) =>
      db.transaction(async (tx) => {
        const row = await locked(tx, params.id);
        if (row.hostId !== req.auth!.accountId) throw new NotFoundError();
        await organizer(tx, row.hostId);
        if (row.status !== 'published') throw conflict();
        if (body.action === 'invite') {
          if (row.starts.getTime() <= Date.now()) throw conflict();
          const [user] = await tx
            .select({ id: users.id })
            .from(users)
            .where(and(eq(users.username, body.username), eq(users.status, 'active')));
          if (!user || user.id === row.hostId) throw new NotFoundError();
          const [inserted] = await tx
            .insert(p)
            .values({ userId: user.id, eventId: row.id, status: 'invited' })
            .onConflictDoNothing()
            .returning();
          if (!inserted) throw conflict();
          await notify(tx, row.id, 'invited', user.id);
        } else {
          const [target] = await tx
            .select()
            .from(p)
            .where(and(eq(p.id, body.id), eq(p.eventId, row.id)));
          if (!target) throw new NotFoundError();
          const attendance = ['attended', 'absent'].includes(body.action);
          if (
            attendance
              ? target.status !== 'approved' || row.starts.getTime() > Date.now()
              : target.status !== 'pending' || row.starts.getTime() <= Date.now()
          )
            throw conflict();
          const status =
            body.action === 'approve'
              ? await capacity(tx, row)
              : body.action === 'decline'
                ? 'declined'
                : body.action;
          await tx.update(p).set({ status, queuedAt: new Date() }).where(eq(p.id, target.id));
          await notify(tx, row.id, status, target.userId);
        }
        return { data: params };
      }),
  });
  api.route({
    method: 'post',
    access: 'staff',
    permission: 'events.cancel',
    recentPassword: true,
    path: admin + '/:id/cancel',
    tag,
    params,
    body: z.strictObject({ reason: z.string().trim().min(10).max(500) }),
    summary: 'Cancel an event as staff',
    response: ok,
    handler: async ({ req, body, params }) =>
      db.transaction(async (tx) => {
        const row = await locked(tx, params.id);
        if (['completed', 'cancelled'].includes(row.status)) throw conflict();
        await tx.update(e).set({ status: 'cancelled', announcement: body.reason }).where(eq(e.id, row.id));
        await notify(tx, row.id, 'cancelled');
        await notify(tx, row.id, 'cancelled', row.hostId);
        await recordAudit(
          tx,
          {
            actor: { type: 'staff', id: req.auth!.accountId },
            action: 'event.cancelled',
            subject: { type: 'event', id: row.id },
          },
          ctx.ipSecret,
        );
        return { data: params };
      }),
  });
}
