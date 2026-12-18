import { randomUUID } from 'node:crypto';
import { mkdir, writeFile, unlink, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { eq, desc, count, sum } from 'drizzle-orm';
import multer from 'multer';
import sharp from 'sharp';
import { z } from 'zod';
import { AppError, NotFoundError } from '../../common/errors.js';
import { recordAudit } from '../../common/audit/audit.js';
import type { AppContext } from '../../context.js';
import type { ApiRegistry } from '../../http/api.js';
import { limiter } from '../auth/limits.js';
import { destinations } from '../destinations/destinations.table.js';
import { readSettings } from '../settings/settings.js';
import { media } from './media.table.js';

const limit = 8 * 1024 * 1024;
const formats = ['image/jpeg', 'image/png', 'image/webp'];
export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 1, fields: 2, fileSize: limit, fieldSize: 1500 },
}).single('image');
const entry = z.object({
  id: z.uuid(),
  alt: z.string(),
  credit: z.string().nullable(),
  width: z.number(),
  height: z.number(),
  bytes: z.number(),
  approved: z.boolean(),
  uses: z.number(),
});
const params = z.object({ id: z.uuid() });
const fields = z.strictObject({
  alt: z.string().trim().min(1).max(240),
  credit: z.string().trim().max(150).optional(),
});
const ok = { description: 'Updated', schema: z.object({ data: z.object({ id: z.uuid() }) }) };
const base = '/api/v1/admin/media';
const staff = { access: 'staff', permission: 'media.manage', tag: 'Media' } as const;
function folder(ctx: AppContext) {
  if (!ctx.mediaRoot) throw new AppError(503, 'storage_unavailable', 'Storage is not configured.');
  return ctx.mediaRoot;
}
export async function encode(file?: Express.Multer.File) {
  if (!file || !formats.includes(file.mimetype))
    throw new AppError(400, 'invalid_image', 'Select a JPEG, PNG or WebP file.');
  try {
    const image = sharp(file.buffer, { limitInputPixels: 24000000, failOn: 'warning' });
    const meta = await image.metadata();
    if ('image/' + meta.format !== file.mimetype || (meta.pages ?? 1) !== 1) throw new Error();
    return await image
      .rotate()
      .resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true });
  } catch {
    throw new AppError(400, 'invalid_image', 'Invalid or oversized image.');
  }
}
export function registerMedia(api: ApiRegistry, ctx: AppContext) {
  const { db } = ctx.database;
  api.route({
    method: 'get',
    path: '/api/v1/admin/settings/storage',
    access: 'staff',
    permission: 'settings.storage.manage',
    tag: 'Settings',
    summary: 'Check storage and usage',
    response: {
      description: 'Storage health',
      schema: z
        .object({
          data: z.object({
            available: z.boolean(),
            files: z.number(),
            bytes: z.number(),
            limit: z.number(),
            formats: z.array(z.string()),
          }),
        })
        .meta({ id: 'StorageStatus' }),
    },
    handler: async () => {
      const [stats] = await db.select({ files: count(), bytes: sum(media.bytes) }).from(media);
      let available = false;
      if (ctx.mediaRoot) {
        const probe = join(ctx.mediaRoot, randomUUID() + '.probe');
        try {
          await mkdir(ctx.mediaRoot, { recursive: true, mode: 0o700 });
          await writeFile(probe, '', { flag: 'wx', mode: 0o600 });
          await unlink(probe);
          available = true;
        } catch {
          available = false;
        }
      }
      return {
        data: { available, files: stats?.files ?? 0, bytes: Number(stats?.bytes ?? 0), limit, formats },
      };
    },
  });
  api.route({
    ...staff,
    method: 'get',
    path: base,
    summary: 'List media and usage counts',
    query: z.object({ offset: z.coerce.number().int().min(0).default(0) }),
    response: {
      description: 'Library',
      schema: z.object({ data: z.array(entry) }).meta({ id: 'MediaLibrary' }),
    },
    handler: async ({ query }) => {
      const images = Object.values((await readSettings(db, 'general')).front?.images ?? {});
      return {
        data: (
          await db
            .select({ item: media, uses: count(destinations.id) })
            .from(media)
            .leftJoin(destinations, eq(media.id, destinations.imageId))
            .groupBy(media.id)
            .orderBy(desc(media.createdAt), media.id)
            .limit(30)
            .offset(query.offset)
        ).map((r) => ({ ...r.item, uses: r.uses + images.filter((id) => id === r.item.id).length })),
      };
    },
  });
  api.route({
    ...staff,
    method: 'post',
    path: base,
    summary: 'Upload image with alt text and optional credit',
    body: fields,
    multipart: true,
    before: [
      limiter(ctx, 'media', 60000, 20, (r) => r.auth!.accountId),
      (req, res, next) =>
        upload(req, res, (error: unknown) =>
          next(error ? new AppError(400, 'invalid_image', 'Check the file size and fields.') : undefined),
        ),
    ],
    response: ok,
    handler: async ({ req, body }) => {
      const root = folder(ctx);
      const { data, info } = await encode(req.file);
      const id = randomUUID(),
        file = join(root, id + '.webp');
      await mkdir(root, { recursive: true, mode: 0o700 });
      await writeFile(file, data, { mode: 0o600, flag: 'wx' });
      try {
        await db.transaction(async (tx) => {
          await tx.insert(media).values({
            id,
            alt: body.alt,
            credit: body.credit || null,
            width: info.width,
            height: info.height,
            bytes: data.length,
          });
          await recordAudit(
            tx,
            {
              actor: { type: 'staff', id: req.auth!.accountId },
              action: 'media.uploaded',
              subject: { type: 'media', id },
            },
            ctx.ipSecret,
          );
        });
      } catch (error) {
        await unlink(file);
        throw error;
      }
      return { data: { id } };
    },
  });
  for (const admin of [true, false]) {
    api.route({
      ...(admin ? staff : { access: 'public' as const, tag: 'Media' }),
      method: 'get',
      path: (admin ? base : '/api/v1/media') + '/:id/image',
      params,
      summary: 'Read a processed WebP image',
      handler: async ({ params: { id }, res }) => {
        const [row] = await db.select().from(media).where(eq(media.id, id));
        if (!row || (!admin && !row.approved)) throw new NotFoundError();
        res
          .set('Cache-Control', 'private, no-store')
          .type('image/webp')
          .send(await readFile(join(folder(ctx), id + '.webp')));
      },
    });
  }
  api.route({
    ...staff,
    method: 'post',
    path: base + '/:id/approve',
    params,
    summary: 'Approve processed media for public display',
    response: ok,
    handler: async ({ params: { id }, req }) => {
      await db.transaction(async (tx) => {
        const [row] = await tx.update(media).set({ approved: true }).where(eq(media.id, id)).returning();
        if (!row) throw new NotFoundError();
        await recordAudit(
          tx,
          {
            actor: { type: 'staff', id: req.auth!.accountId },
            action: 'media.approved',
            subject: { type: 'media', id },
          },
          ctx.ipSecret,
        );
      });
      return { data: { id } };
    },
  });
  api.route({
    ...staff,
    method: 'delete',
    path: base + '/:id',
    params,
    recentPassword: true,
    summary: 'Delete unused media',
    response: ok,
    handler: async ({ params: { id }, req }) => {
      const file = join(folder(ctx), id + '.webp');
      await db.transaction(async (tx) => {
        const [row] = await tx.select().from(media).where(eq(media.id, id)).for('update');
        if (!row) throw new NotFoundError();
        const [used] = await tx
          .select({ id: destinations.id })
          .from(destinations)
          .where(eq(destinations.imageId, id))
          .limit(1);
        const siteImages = (await readSettings(tx, 'general')).front?.images ?? {};
        if (used || Object.values(siteImages).includes(id))
          throw new AppError(409, 'media_in_use', 'This image is in use.');
        await tx.delete(media).where(eq(media.id, id));
        await recordAudit(
          tx,
          {
            actor: { type: 'staff', id: req.auth!.accountId },
            action: 'media.deleted',
            subject: { type: 'media', id },
          },
          ctx.ipSecret,
        );
      });
      await unlink(file).catch(() => req.log.warn({ id }, 'media cleanup required'));
      return { data: { id } };
    },
  });
}
