import { createHmac, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import { AppError } from '../../common/errors.js';
import type { AppContext } from '../../context.js';
import { readSettings } from './settings.js';

function signature(secret: string, revision: string, expires: string) {
  return createHmac('sha256', secret)
    .update('maintenance-preview:v1:' + revision + ':' + expires)
    .digest('base64url');
}

export function signPreview(secret: string, revision: string) {
  const expires = String(Date.now() + 10 * 60_000);
  return expires + '.' + signature(secret, revision, expires);
}

export function validPreview(secret: string, revision: string, token?: string) {
  if (!token || !/^\d{13}\.[A-Za-z0-9_-]{43}$/.test(token)) return false;
  const [expires, mac] = token.split('.');
  if (!expires || !mac || Number(expires) <= Date.now()) return false;
  return timingSafeEqual(Buffer.from(mac), Buffer.from(signature(secret, revision, expires)));
}

// Mounted on /api/v1. Check the shared row on every public request so switching off
// and back on revokes all previous links, including on other API instances.
export function maintenanceGate(ctx: AppContext): RequestHandler {
  return async (req, res, next) => {
    const path = req.path.toLowerCase().replace(/\/$/, '');
    if (path.startsWith('/admin/') || path.startsWith('/health/') || path === '/auth/logout') return next();
    const state = await readSettings(ctx.database.db, 'maintenance');
    res.set('Cache-Control', 'private, no-store');
    const preview =
      state.enabled &&
      validPreview(ctx.ipSecret, state.revision, req.get('Authorization')?.replace(/^Bearer /, ''));
    if (path === '/site') {
      res.locals.maintenance = state.enabled;
      res.locals.preview = preview;
      return next();
    }
    if (!state.enabled || (preview && ['GET', 'HEAD'].includes(req.method))) return next();
    res.set('Retry-After', '60');
    throw new AppError(503, 'maintenance', 'The site is temporarily closed for maintenance.');
  };
}
