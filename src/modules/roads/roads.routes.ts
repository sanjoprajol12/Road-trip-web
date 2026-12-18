import type { Db } from '../../database/client.js';
import { defaults, ranking, preferences, matches, rank } from './matches.js';
import { desc, eq, and } from 'drizzle-orm';
import { z } from 'zod';
import { recordAudit } from '../../common/audit/audit.js';
import { AppError, NotFoundError } from '../../common/errors.js';
import type { AppContext } from '../../context.js';
import type { ApiRegistry } from '../../http/api.js';
import { destinations } from '../destinations/destinations.table.js';
import { rankingVersions, services } from './roads.table.js';
import { detail, summary, filters, routeForm, serviceForm, service, roadStore, slug } from './roads.js';

export function registerRoads(api: ApiRegistry, ctx: AppContext) {
  const store = roadStore(ctx);
  const { db } = ctx.database;
  const tag = 'Routes';
  async function current(database: Db = db) {
    const [row] = await database
      .select()
      .from(rankingVersions)
      .orderBy(desc(rankingVersions.version))
      .limit(1);
    return ranking.parse(row ?? defaults);
  }
  const rulesPath = '/api/v1/admin/route-ranking';
  const settings = {
    access: 'staff',
    permission: 'content.routes.manage',
    tag,
    path: rulesPath,
    response: { description: 'Active rules', schema: z.object({ data: ranking }) },
  } as const;
  api.route({
    ...settings,
    method: 'get',
    summary: 'Read the current ranking weights',
    handler: async () => ({ data: await current() }),
  });
  api.route({
    ...settings,
    method: 'put',
    summary: 'Publish a new version of route weights',
    body: ranking,
    handler: async ({ body, req }) =>
      db.transaction(async (tx) => {
        const last = await current(tx);
        if (last.version !== body.version) throw new AppError(409, 'conflict', 'Reload ranking settings.');
        const data = { weights: body.weights, version: body.version + 1 };
        const [created] = await tx.insert(rankingVersions).values(data).onConflictDoNothing().returning();
        if (!created) throw new AppError(409, 'conflict', 'Reload ranking settings.');
        await recordAudit(
          tx,
          { actor: { type: 'staff', id: req.auth!.accountId }, action: 'routes.ranking_published', data },
          ctx.ipSecret,
        );
        return { data };
      }),
  });

  api.route({
    method: 'get',
    path: '/api/v1/route-matches',
    access: 'public',
    tag,
    summary: 'Rank published routes within riding and fuel limits',
    query: preferences,
    response: { description: 'Route matches', schema: matches },
    handler: async ({ query, res }) => {
      res.set('Cache-Control', 'private, no-store');
      return rank(await store.candidates(), query, await current());
    },
  });
  const staff = { access: 'staff', permission: 'content.routes.manage', tag } as const;
  const path = '/api/v1/admin/routes';
  const params = z.object({ id: z.uuid() });
  const ok = { description: 'Saved', schema: z.object({ data: params }) };
  for (const admin of [true, false]) {
    const base = admin ? path : '/api/v1/routes';
    const access = admin ? staff : { access: 'public' as const, tag };
    api.route({
      ...access,
      method: 'get',
      path: base,
      query: filters,
      summary: 'Filter routes',
      response: { description: 'Routes', schema: z.object({ data: z.array(summary) }) },
      handler: async ({ query }) => ({ data: z.array(summary).parse(await store.list(admin, query)) }),
    });
    api.route({
      ...access,
      method: 'get',
      path: base + '/:slug',
      params: z.object({ slug }),
      summary: 'Read checkpoints and services',
      response: { description: 'Route', schema: z.object({ data: detail }) },
      handler: async ({ params }) => ({ data: await store.read(admin, params.slug) }),
    });
  }
  api.route({
    ...staff,
    method: 'post',
    path,
    body: routeForm,
    summary: 'Create a route',
    response: ok,
    handler: async ({ req, body }) => ({ data: await store.save(body, req.auth!.accountId) }),
  });
  api.route({
    ...staff,
    method: 'put',
    path: path + '/:id',
    params,
    body: routeForm,
    summary: 'Update a versioned route',
    response: ok,
    handler: async ({ req, body, params }) => ({
      data: await store.save(body, req.auth!.accountId, params.id),
    }),
  });
  const admin = { access: 'staff', permission: 'content.services.manage', tag } as const;
  const points = '/api/v1/admin/services';
  api.route({
    method: 'get',
    path: '/api/v1/destinations/:id/services',
    access: 'public',
    tag,
    params,
    summary: 'Read services for published destination',
    response: { description: 'Services', schema: z.object({ data: z.array(service) }) },
    handler: async ({ params }) => ({
      data: (
        await db
          .select({ point: services })
          .from(services)
          .innerJoin(destinations, eq(destinations.id, services.destinationId))
          .where(and(eq(services.destinationId, params.id), eq(destinations.published, true)))
          .orderBy(services.name)
      ).map((r) => service.parse(r.point)),
    }),
  });
  api.route({
    ...admin,
    method: 'post',
    path: points,
    body: serviceForm,
    summary: 'Add a sourced service',
    response: ok,
    handler: async ({ req, body }) =>
      db.transaction(async (tx) => {
        const [place] = await tx
          .select()
          .from(destinations)
          .where(eq(destinations.id, body.destinationId))
          .for('share');
        if (!place) throw new NotFoundError();
        const [row] = await tx.insert(services).values(body).returning();
        await recordAudit(
          tx,
          {
            actor: { type: 'staff', id: req.auth!.accountId },
            action: 'service.created',
            subject: { type: 'service', id: row!.id },
          },
          ctx.ipSecret,
        );
        return { data: { id: row!.id } };
      }),
  });
  api.route({
    ...admin,
    method: 'delete',
    path: points + '/:id',
    params,
    summary: 'Remove service',
    response: ok,
    handler: async ({ req, params }) =>
      db.transaction(async (tx) => {
        const [row] = await tx.delete(services).where(eq(services.id, params.id)).returning();
        if (!row) throw new NotFoundError();
        await recordAudit(
          tx,
          {
            actor: { type: 'staff', id: req.auth!.accountId },
            action: 'service.deleted',
            subject: { type: 'service', id: row.id },
          },
          ctx.ipSecret,
        );
        return { data: params };
      }),
  });
}
