import type { RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { PostgresRateLimitStore } from '../../common/rate-limit.js';
import type { AppContext } from '../../context.js';

// Per-route limits (API_DESIGN §6) on top of the general /api limit. Keyed by email + IP where an email is
// sent, so one attacker cannot lock a rider out from elsewhere, and spraying many emails from one IP still
// hits the IP part of the general limit.
export function limiter(
  ctx: AppContext,
  scope: string,
  windowMs: number,
  limit: number,
  key: (req: Parameters<RequestHandler>[0]) => string,
) {
  return rateLimit({
    windowMs,
    store: new PostgresRateLimitStore(ctx.database.db, scope, ctx.rateLimitSecret ?? ctx.ipSecret, windowMs),
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: key,
    handler: (req, res) => {
      res.status(429).json({
        error: {
          code: 'rate_limited',
          message: 'Too many attempts. Please wait a few minutes and try again.',
          requestId: String(req.id),
        },
      });
    },
  });
}

const ip = (req: Parameters<RequestHandler>[0]) => ipKeyGenerator(req.ip ?? 'unknown');
const email = (req: Parameters<RequestHandler>[0]) => {
  const e = (req.body as { email?: unknown } | undefined)?.email;
  return typeof e === 'string' ? e.trim().toLowerCase() : '';
};

export function authLimiters(ctx: AppContext) {
  const { limits } = ctx;
  return {
    login: (scope: string) =>
      limiter(ctx, `login:${scope}`, 60_000, limits.login, (r) => `${email(r)}:${ip(r)}`),
    register: limiter(ctx, 'rider-register', 60 * 60_000, limits.register, ip),
    recovery: (scope: string) =>
      limiter(ctx, `recovery:${scope}`, 10 * 60_000, limits.recovery, (r) => `${email(r)}:${ip(r)}`),
    // One-time links (staff set-up link, invitation): per IP only, because no email is sent. Higher than
    // `recovery` so several people behind one office IP can enrol at once (owner, 2026-11-29).
    tokenLink: (scope: string) => limiter(ctx, `token-link:${scope}`, 10 * 60_000, limits.tokenLink, ip),
    // After sign-in: per session, so a stolen password cannot brute-force the 6-digit code.
    secondFactor: (scope: string) =>
      limiter(ctx, `second-factor:${scope}`, 60_000, limits.secondFactor, (r) => r.auth?.sessionId ?? ip(r)),
  };
}
