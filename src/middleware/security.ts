import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { AppError } from '../common/errors.js';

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

// shortcut: in-memory counters are per process; move to a PostgreSQL store before running a second
// API instance (TD-19). Keyed by client IP; sign-in routes add their own limits (auth/limits.ts).
export function apiRateLimit(perMinute: number): RequestHandler {
  return rateLimit({
    windowMs: 60_000,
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
