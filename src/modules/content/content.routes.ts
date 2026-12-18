import { ipKeyGenerator } from 'express-rate-limit';
import { randomUUID } from 'node:crypto';
import { and, eq, desc, sql, inArray, isNull, gt, lte, or } from 'drizzle-orm';
import { z } from 'zod';
import { AppError, NotFoundError } from '../../common/errors.js';
import { recordAudit } from '../../common/audit/audit.js';
import { requireIndependentReviewer } from '../../common/authz/review.js';
import { staffCan } from '../../common/authz/identity.js';
import type { ApiRegistry } from '../../http/api.js';
import type { AppContext } from '../../context.js';
import { claims } from '../verification/claims.table.js';
import { limiter } from '../auth/limits.js';
import { seal, unseal } from '../settings/secrets.js';
import { articles as a, messages as m } from './content.table.js';
const kind = z.enum(['home', 'notice', 'page', 'faq', 'blog', 'team', 'guide', 'checklist']);
const permission = {
  home: 'cms.home.edit',
  notice: 'cms.notices.manage',
  page: 'cms.pages.manage',
  faq: 'cms.faqs.manage',
  blog: 'cms.blog.manage',
  team: 'cms.team.manage',
  guide: 'guides.manage',
  checklist: 'guides.manage',
} as const;
const field = z.enum(['mechanical', 'medical', 'road_safety']);
const form = z.strictObject({
  title: z.string().trim().min(1).max(160),
  slug: z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .max(120),
  body: z.string().trim().min(2).max(16000),
  source: z.string().trim().min(3).max(500).nullable(),
  field: field.nullable(),
  position: z.number().int().min(0).max(9999),
  starts: z.iso.datetime().nullable(),
  expires: z.iso.datetime().nullable(),
});
const output = z
  .object({
    ...form.shape,
    id: z.uuid(),
    kind,
    status: z.enum(['draft', 'published', 'archived']),
    version: z.number(),
    reviewed: z.string().nullable(),
  })
  .meta({ id: 'Article' });
const params = z.object({ id: z.uuid() });
const path = '/api/v1/admin/content/';
const tag = 'Publishing';
const offset = z.coerce.number().int().min(0).default(0);
const ok = { description: 'Saved', schema: z.object({ data: params }) };
const list = { description: 'Articles', schema: z.object({ data: z.array(output) }) };
const conflict = () => new AppError(409, 'conflict', 'Check the article version, source and review.');
function present(row: typeof a.$inferSelect) {
  return output.parse({
    ...row,
    starts: row.starts?.toISOString() ?? null,
    expires: row.expires?.toISOString() ?? null,
    reviewed: row.reviewed?.toISOString() ?? null,
  });
}
const validReview = sql`${a.reviewed} > now() - interval '365 days' and exists(select 1 from verification_claims v join users u on u.id=v.user_id where v.user_id=${a.reviewer} and v.kind=${a.field} and v.status='approved' and u.status='active')`;
const visible = and(
  eq(a.status, 'published'),
  or(isNull(a.starts), lte(a.starts, sql`now()`)),
  or(isNull(a.expires), gt(a.expires, sql`now()`)),
  or(isNull(a.field), validReview),
);
export function registerContent(api: ApiRegistry, ctx: AppContext) {
  const { db } = ctx.database;
  api.route({
    method: 'get',
    path: '/api/v1/content',
    tag,
    access: 'public',
    summary: 'Read published content within its visibility window',
    query: z.object({ kind, offset }),
    response: list,
    handler: async ({ query }) => ({
      data: (
        await db
          .select()
          .from(a)
          .where(and(visible, eq(a.kind, query.kind)))
          .orderBy(a.position, a.id)
          .limit(20)
          .offset(query.offset)
      ).map(present),
    }),
  });
  api.route({
    method: 'get',
    path: '/api/v1/content/:slug',
    tag,
    access: 'public',
    summary: 'Read a published article',
    params: z.object({ slug: form.shape.slug }),
    response: { description: 'Article', schema: z.object({ data: output }) },
    handler: async ({ params }) => {
      const [row] = await db
        .select()
        .from(a)
        .where(and(visible, eq(a.slug, params.slug)));
      if (!row) throw new NotFoundError();
      return { data: present(row) };
    },
  });
  for (const k of kind.options) {
    const safety = k === 'guide' || k === 'checklist';
    const base = path + k;
    const staff = { tag, access: 'staff', permission: permission[k] } as const;
    api.route({
      ...staff,
      method: 'get',
      path: base,
      summary: 'Manage ' + k,
      query: z.object({ offset, q: z.string().trim().max(120).optional() }),
      response: list,
      handler: async ({ query }) => ({
        data: (
          await db
            .select()
            .from(a)
            .where(
              and(eq(a.kind, k), query.q ? sql`strpos(lower(${a.title}),lower(${query.q}))>0` : undefined),
            )
            .orderBy(a.position, a.id)
            .limit(20)
            .offset(query.offset)
        ).map(present),
      }),
    });
    api.route({
      ...staff,
      method: 'post',
      path: base,
      summary: 'Save a ' + k + ' draft and clear earlier reviews',
      body: form
        .extend({ id: z.uuid().optional(), version: z.number().int().optional() })
        .refine(
          (v) =>
            (!v.starts || !v.expires || v.starts < v.expires) &&
            (safety ? !!v.field && !!v.source : !v.field),
        ),
      response: ok,
      handler: async ({ req, body }) => {
        const { id, version, ...input } = body;
        const author = req.auth!.accountId;
        const value = {
          ...input,
          starts: input.starts ? new Date(input.starts) : null,
          expires: input.expires ? new Date(input.expires) : null,
          kind: k,
          author,
          status: 'draft',
          reviewer: null,
          reviewed: null,
        };
        try {
          return await db.transaction(async (tx) => {
            const [row] = id
              ? await tx
                  .update(a)
                  .set({ ...value, version: sql`${a.version}+1` })
                  .where(and(eq(a.id, id), eq(a.kind, k), eq(a.version, version ?? 0)))
                  .returning()
              : await tx.insert(a).values(value).returning();
            if (!row) throw conflict();
            await recordAudit(
              tx,
              {
                actor: { type: 'staff', id: author },
                action: 'content.saved',
                subject: { type: k, id: row.id },
                data: { version: row.version },
              },
              ctx.ipSecret,
            );
            return { data: { id: row.id } };
          });
        } catch (e) {
          if (e instanceof Error && (e.cause as { code?: string })?.code === '23505') throw conflict();
          throw e;
        }
      },
    });
    api.route({
      ...staff,
      method: 'post',
      path: base + '/:id/status',
      params,
      summary: 'Publish or archive ' + k,
      body: z.strictObject({ status: z.enum(['published', 'archived']), version: z.number().int() }),
      response: ok,
      handler: async ({ req, params, body }) => {
        if (
          !staffCan(
            req.identity,
            safety ? 'guides.publish' : k === 'home' ? 'cms.home.publish' : 'cms.content.publish',
          )
        )
          throw new AppError(403, 'forbidden', 'Publishing permission required.');
        return db.transaction(async (tx) => {
          const [row] = await tx
            .update(a)
            .set({ status: body.status, version: sql`${a.version}+1` })
            .where(
              and(
                eq(a.id, params.id),
                eq(a.kind, k),
                eq(a.version, body.version),
                safety && body.status === 'published' ? validReview : undefined,
              ),
            )
            .returning();
          if (!row) throw conflict();
          await recordAudit(
            tx,
            {
              actor: { type: 'staff', id: req.auth!.accountId },
              action: 'content.' + body.status,
              subject: { type: k, id: row.id },
              data: { version: row.version },
            },
            ctx.ipSecret,
          );
          return { data: params };
        });
      },
    });
  }
  const reviews = '/api/v1/me/guide-reviews';
  api.route({
    access: 'rider',
    method: 'get',
    tag,
    path: reviews,
    summary: 'Find draft guides in your verified fields',
    response: list,
    handler: async ({ req }) => {
      const eligible = db
        .select({ kind: claims.kind })
        .from(claims)
        .where(and(eq(claims.userId, req.auth!.accountId), eq(claims.status, 'approved')));
      const rows = await db
        .select()
        .from(a)
        .where(and(eq(a.status, 'draft'), isNull(a.reviewed), inArray(a.field, eligible)))
        .orderBy(a.position)
        .limit(30);
      return { data: rows.map(present) };
    },
  });
  api.route({
    access: 'rider-write',
    method: 'post',
    tag,
    path: reviews + '/:id',
    params,
    summary: 'Approve the reviewed version as a verified expert',
    body: z.strictObject({ version: z.number().int() }),
    response: ok,
    handler: async ({ req, params, body }) =>
      db.transaction(async (tx) => {
        const id = req.auth!.accountId;
        const [row] = await tx
          .select()
          .from(a)
          .where(
            and(eq(a.id, params.id), eq(a.status, 'draft'), isNull(a.reviewed), eq(a.version, body.version)),
          )
          .for('update');
        if (!row?.author || !row.field) throw new NotFoundError();
        const [claim] = await tx
          .select()
          .from(claims)
          .where(and(eq(claims.userId, id), eq(claims.kind, row.field), eq(claims.status, 'approved')))
          .for('share');
        if (!claim) throw new NotFoundError();
        await requireIndependentReviewer(tx, row.author, id);
        await tx.update(a).set({ reviewer: id, reviewed: new Date() }).where(eq(a.id, row.id));
        await recordAudit(
          tx,
          { actor: { type: 'rider', id }, action: 'guide.reviewed', subject: { type: row.kind, id: row.id } },
          ctx.ipSecret,
        );
        return { data: params };
      }),
  });
  const message = z.strictObject({ email: z.email().max(254), message: z.string().trim().min(10).max(3000) });
  const status = z.enum(['new', 'open', 'done', 'spam']);
  api.route({
    method: 'post',
    tag,
    path: '/api/v1/contact',
    access: 'public',
    summary: 'Send a contact message to the staff inbox',
    before: [limiter(ctx, 'contact', 3600000, 5, (r) => ipKeyGenerator(r.ip ?? '127.0.0.1'))],
    body: message,
    response: ok,
    handler: async ({ body }) => {
      const id = randomUUID();
      await db.insert(m).values({ id, sealed: seal(ctx.mfaKey, 'contact:' + id, JSON.stringify(body)) });
      return { data: { id } };
    },
  });
  api.route({
    method: 'get',
    tag,
    path: '/api/v1/admin/contact',
    access: 'staff',
    permission: 'contact.view',
    summary: 'Read contact inbox',
    query: z.object({ offset, status }),
    response: {
      description: 'Messages',
      schema: z
        .object({ data: z.array(message.extend({ id: z.uuid(), status, createdAt: z.string() })) })
        .meta({ id: 'ContactInbox' }),
    },
    handler: async ({ res, query }) => {
      res.set('Cache-Control', 'private, no-store');
      const rows = await db
        .select()
        .from(m)
        .where(eq(m.status, query.status))
        .orderBy(desc(m.createdAt))
        .limit(25)
        .offset(query.offset);
      return {
        data: rows.map((r) => ({
          ...message.parse(JSON.parse(unseal(ctx.mfaKey, 'contact:' + r.id, r.sealed))),
          id: r.id,
          status: status.parse(r.status),
          createdAt: r.createdAt.toISOString(),
        })),
      };
    },
  });
  api.route({
    method: 'put',
    tag,
    path: '/api/v1/admin/contact/:id',
    access: 'staff',
    permission: 'contact.manage',
    summary: 'Change inbox status',
    params,
    body: z.strictObject({ status }),
    response: ok,
    handler: async ({ req, params, body }) =>
      db.transaction(async (tx) => {
        const [row] = await tx
          .update(m)
          .set({ status: body.status, updatedAt: new Date() })
          .where(eq(m.id, params.id))
          .returning();
        if (!row) throw new NotFoundError();
        await recordAudit(
          tx,
          {
            actor: { type: 'staff', id: req.auth!.accountId },
            action: 'contact.updated',
            subject: { type: 'contact', id: row.id },
            data: body,
          },
          ctx.ipSecret,
        );
        return { data: params };
      }),
  });
}
