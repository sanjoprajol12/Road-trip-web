import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { AppError } from '../common/errors.js';
import { PostgresRateLimitStore } from '../common/rate-limit.js';
import type { Db } from '../database/client.js';

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// CSRF layer 1 (TD-09): a browser always sends Origin on cross-site state-changing requests. Refuse any
// origin that is not one of our two web apps. Layer 2 is the session-bound token header
// (src/modules/auth/sessions.ts, csrfCheck). A request without Origin is not from a cross-site browser form, so it passes here.
export function originCheck(allowedOrigins: string[]): RequestHandler {
  const allowed = new Set(allowedOrigins.map((u) => new URL(u).origin));
  return (req, _res, next) => {
    const origin = req.get('origin');
    if (UNSAFE.has(req.method) && origin && !allowed.has(origin)) {
      return next(new AppError(403, 'csrf_failed', 'This request came from a site that is not allowed.'));
    }
    next();
  };
}

// The general per-IP counter shares the database across all API processes.
export function apiRateLimit(perMinute: number, db: Db, secret: string): RequestHandler {
  const windowMs = 60_000;
  return rateLimit({
    windowMs,
    store: new PostgresRateLimitStore(db, 'api', secret, windowMs),
    limit: perMinute,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) => {
      res.status(429).json({
        error: {
          code: 'rate_limited',
          message: 'Too many requests. Please wait a moment.',
          requestId: String(req.id),
        },
      });
    },
  });
}
