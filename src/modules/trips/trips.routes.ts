import { routeLink, routeInfo, resolveRoutes } from './route-references.js';
import { and, eq, desc, sql, isNull, or, gt } from 'drizzle-orm';
import { z } from 'zod';
import { AppError, NotFoundError } from '../../common/errors.js';
import type { ApiRegistry } from '../../http/api.js';
import type { Db } from '../../database/client.js';
import type { AppContext } from '../../context.js';
import { users } from '../auth/auth.tables.js';
import { trips, members } from './trips.table.js';
const name = z.string().trim().min(1).max(120);
const money = z.number().nonnegative().max(100000000).multipleOf(0.01);
const plan = z.strictObject({
  motorcycle: z.string().trim().max(120),
  notes: z.string().max(3000),
  budget: money,
  fuel: z
    .strictObject({
      km: z.number().min(0.01).max(100000),
      efficiency: z.number().min(0.1).max(300),
      price: money.positive().max(10000),
      litres: z.number().min(0.01).max(500),
    })
    .optional(),
  stops: z
    .array(
      z.strictObject({
        date: z.iso.date(),
        name,
        overnight: z.boolean(),
        kind: z.enum(['free', 'service', 'place', 'route', 'destination', 'segment']),
        reference: z.uuid().nullable(),
        route: routeLink.optional(),
      }),
    )
    .max(120),
  costs: z
    .array(
      z.strictObject({
        name,
        category: z.enum(['fuel', 'food', 'lodging', 'permits', 'maintenance', 'other']).optional(),
        planned: money,
        spent: money,
      }),
    )
    .max(100),
  checklist: z.array(z.strictObject({ name, done: z.boolean() })).max(120),
});
const form = z.strictObject({ name, start: z.iso.date(), end: z.iso.date(), plan });
const validate = (v: z.infer<typeof form>) => {
  const seen = new Set<string>();
  return (
    v.start <= v.end &&
    v.plan.stops.every((s) => {
      if (s.date < v.start || s.date > v.end) return false;
      if ((s.kind === 'route' || s.kind === 'segment' || s.kind === 'destination') !== Boolean(s.route))
        return false;
      if (s.kind === 'free') return !s.reference;
      if (!s.reference || seen.has(s.reference)) return false;
      seen.add(s.reference);
      return true;
    })
  );
};
const role = z.enum(['owner', 'editor', 'viewer']);
const summary = z.object({
  id: z.uuid(),
  name,
  start: z.string(),
  end: z.string(),
  role,
  invited: z.boolean(),
});
const detail = summary
  .extend({
    plan,
    routes: z.array(routeInfo),
    version: z.number(),
    privateNote: z.string(),
    members: z.array(z.object({ id: z.uuid(), name, role, invited: z.boolean() })),
  })
  .meta({ id: 'Trip' });
const params = z.object({ id: z.uuid() });
const path = '/api/v1/me/trips';
const tag = 'Trips';
const write = { access: 'rider-write', tag } as const;
const ok = { description: 'Saved', schema: z.object({ data: params }) };
const conflict = () => new AppError(409, 'conflict', 'The trip changed. Reload it.');
async function access(tx: Db, id: string, userId: string, lock = false) {
  const query = tx
    .select({ trip: trips, member: members })
    .from(trips)
    .innerJoin(members, eq(trips.id, members.tripId))
    .where(and(eq(trips.id, id), eq(members.userId, userId), isNull(members.expires)));
  const [row] = await (lock ? query.for('update') : query);
  if (!row) throw new NotFoundError();
  return row;
}
export function registerTrips(api: ApiRegistry, ctx: AppContext) {
  const { db } = ctx.database;
  api.route({
    method: 'get',
    access: 'rider',
    path,
    tag,
    summary: 'Your trips and invitations',
    response: { description: 'Trips', schema: z.object({ data: z.array(summary) }).meta({ id: 'TripList' }) },
    handler: async ({ req }) => {
      const list = await db
        .select({
          id: trips.id,
          name: trips.name,
          start: trips.start,
          end: trips.end,
          role: members.role,
          expires: members.expires,
        })
        .from(trips)
        .innerJoin(members, eq(trips.id, members.tripId))
        .where(
          and(
            eq(members.userId, req.auth!.accountId),
            or(isNull(members.expires), gt(members.expires, new Date())),
          ),
        )
        .orderBy(desc(trips.start), trips.id);
      return { data: list.map((m) => summary.parse({ ...m, invited: !!m.expires })) };
    },
  });
  api.route({
    method: 'get',
    access: 'rider',
    path: path + '/:id',
    tag,
    params,
    summary: 'Read a trip as an accepted member',
    response: { description: 'Trip', schema: z.object({ data: detail }) },
    handler: async ({ req, params: { id } }) => {
      const { member, trip } = await access(db, id, req.auth!.accountId);
      const people =
        member.role === 'owner'
          ? await db
              .select({
                id: members.id,
                name: users.displayName,
                role: members.role,
                expires: members.expires,
              })
              .from(members)
              .innerJoin(users, eq(members.userId, users.id))
              .where(eq(members.tripId, id))
          : [];
      return {
        data: detail.parse({
          ...trip,
          routes: await resolveRoutes(db, plan.parse(trip.plan).stops),
          role: member.role,
          invited: false,
          privateNote: member.privateNote ?? '',
          members: people.map((p) => ({ ...p, invited: !!p.expires })),
        }),
      };
    },
  });
  api.route({
    ...write,
    method: 'post',
    path,
    summary: 'Create a private trip',
    body: form.refine(validate),
    response: ok,
    handler: async ({ req, body }) =>
      db.transaction(async (tx) => {
        const ownerId = req.auth!.accountId;
        await resolveRoutes(tx, body.plan.stops, true);
        const [row] = await tx
          .insert(trips)
          .values({ ...body, ownerId })
          .returning({ id: trips.id });
        await tx.insert(members).values({ tripId: row!.id, userId: ownerId, role: 'owner' });
        return { data: row! };
      }),
  });
  api.route({
    ...write,
    method: 'patch',
    path: path + '/:id',
    params,
    summary: 'Save the shared itinerary, costs and checklist',
    body: form.extend({ version: z.number().int().positive() }).refine(validate),
    response: ok,
    handler: async ({ req, params, body }) =>
      db.transaction(async (tx) => {
        const { member, trip } = await access(tx, params.id, req.auth!.accountId, true);
        if (member.role === 'viewer') throw new NotFoundError();
        if (trip.version !== body.version) throw conflict();
        await resolveRoutes(tx, body.plan.stops, true);
        await tx
          .update(trips)
          .set({ ...body, updatedAt: new Date(), version: body.version + 1 })
          .where(eq(trips.id, params.id));
        return { data: params };
      }),
  });
  api.route({
    ...write,
    method: 'put',
    path: path + '/:id/my-notes',
    params,
    summary: 'Change only your private note',
    body: z.strictObject({ note: z.string().max(3000) }),
    response: ok,
    handler: async ({ req, params, body }) => {
      const [row] = await db
        .update(members)
        .set({ privateNote: body.note })
        .where(
          and(
            eq(members.tripId, params.id),
            eq(members.userId, req.auth!.accountId),
            isNull(members.expires),
          ),
        )
        .returning({ id: members.id });
      if (!row) throw new NotFoundError();
      return { data: params };
    },
  });
  api.route({
    ...write,
    method: 'delete',
    path: path + '/:id',
    params,
    summary: 'Delete your trip',
    response: ok,
    handler: async ({ req, params }) => {
      const [row] = await db
        .delete(trips)
        .where(and(eq(trips.id, params.id), eq(trips.ownerId, req.auth!.accountId)))
        .returning({ id: trips.id });
      if (!row) throw new NotFoundError();
      return { data: params };
    },
  });
  api.route({
    ...write,
    method: 'post',
    path: path + '/:id/invitations',
    params,
    summary: 'Invite a rider by username for seven days',
    body: z.strictObject({
      username: z.string().trim().toLowerCase().max(30),
      role: z.enum(['editor', 'viewer']),
    }),
    response: ok,
    handler: async ({ req, params, body }) =>
      db.transaction(async (tx) => {
        const { member } = await access(tx, params.id, req.auth!.accountId, true);
        if (member.role !== 'owner') throw new NotFoundError();
        const [user] = await tx
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.username, body.username), eq(users.status, 'active')));
        if (!user || user.id === member.userId) throw new NotFoundError();
        const invitation = { role: body.role, expires: new Date(Date.now() + 7 * 86400000) };
        const [row] = await tx
          .insert(members)
          .values({ tripId: params.id, userId: user.id, ...invitation })
          .onConflictDoUpdate({
            target: [members.tripId, members.userId],
            set: invitation,
            setWhere: sql`${members.expires} is not null`,
          })
          .returning();
        if (!row) throw conflict();
        return { data: params };
      }),
  });
  api.route({
    ...write,
    method: 'post',
    path: path + '/:id/accept',
    params,
    summary: 'Accept your invitation',
    response: ok,
    handler: async ({ req, params }) => {
      const [row] = await db
        .update(members)
        .set({ expires: null })
        .where(
          and(
            eq(members.userId, req.auth!.accountId),
            eq(members.tripId, params.id),
            gt(members.expires, new Date()),
          ),
        )
        .returning();
      if (!row) throw new NotFoundError();
      return { data: params };
    },
  });
  api.route({
    ...write,
    method: 'post',
    path: path + '/:id/leave',
    params,
    summary: 'Leave or decline a trip',
    response: ok,
    handler: async ({ req, params }) => {
      const [row] = await db
        .delete(members)
        .where(
          and(
            eq(members.userId, req.auth!.accountId),
            eq(members.tripId, params.id),
            sql`${members.role}<>'owner'`,
          ),
        )
        .returning();
      if (!row) throw new NotFoundError();
      return { data: params };
    },
  });
  api.route({
    ...write,
    method: 'delete',
    path: path + '/:id/members/:member',
    params: params.extend({ member: z.uuid() }),
    summary: 'Revoke a membership or invitation',
    response: ok,
    handler: async ({ req, params }) =>
      db.transaction(async (tx) => {
        const { member } = await access(tx, params.id, req.auth!.accountId, true);
        if (member.role !== 'owner') throw new NotFoundError();
        const [row] = await tx
          .delete(members)
          .where(
            and(eq(members.id, params.member), eq(members.tripId, params.id), sql`${members.role}<>'owner'`),
          )
          .returning();
        if (!row) throw new NotFoundError();
        return { data: params };
      }),
  });
}
