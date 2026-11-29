import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { Request } from 'express';
import { z } from 'zod';
import { hashIp, recordAudit, type AuditEntry } from '../../common/audit/audit.js';
import { AppError } from '../../common/errors.js';
import type { AppContext } from '../../context.js';
import type { Db } from '../../database/client.js';
import { loginEvents, riderTokens, staffTokens } from './auth.tables.js';
import { randomToken, sha256 } from './crypto.js';
import { passwordSchema } from './password.js';

/** Audit entry with the request's IP hash and id filled in. Pass the transaction of the change. */
export function audit(db: Db, ctx: AppContext, req: Request, entry: Omit<AuditEntry, 'ip' | 'requestId'>) {
  return recordAudit(db, { ...entry, ip: req.ip, requestId: String(req.id) }, ctx.ipSecret);
}

export type LoginOutcome =
  'success' | 'bad_credentials' | 'account_inactive' | 'mfa_success' | 'mfa_failed' | 'enrolment_required';

export function recordLogin(
  db: Db,
  ctx: AppContext,
  req: Request,
  accountType: 'rider' | 'staff',
  accountId: string | null,
  outcome: LoginOutcome,
) {
  return db.insert(loginEvents).values({
    accountType,
    accountId,
    outcome,
    ipHmac: req.ip ? hashIp(req.ip, ctx.ipSecret) : null,
    userAgent: req.get('user-agent')?.slice(0, 300) ?? null,
  });
}

export const emailSchema = z
  .email('Enter a valid email address.')
  .max(254)
  .transform((e) => e.toLowerCase());

// The breach check runs after the length rules, and only on new passwords (Q-27).
export async function acceptNewPassword(ctx: AppContext, password: string, field = 'password') {
  const parsed = passwordSchema.safeParse(password);
  if (!parsed.success)
    throw new AppError(400, 'validation_failed', 'Some fields need attention.', {
      [field]: parsed.error.issues.map((i) => i.message),
    });
  if (await ctx.breachCheck(password))
    throw new AppError(400, 'validation_failed', 'Some fields need attention.', {
      [field]: ['This password has appeared in a known data breach. Please choose another.'],
    });
}

// ---- One-time tokens (email confirmation, password reset, staff MFA enrolment): hashed, purpose-bound, single use ----

export const TOKEN_TTL = {
  email_verify: 24 * 60 * 60_000,
  password_reset: 30 * 60_000,
  mfa_enrol: 15 * 60_000,
} as const;
type Purpose = keyof typeof TOKEN_TTL;

/** Issues a token and voids every older unused token of the same purpose for that account. */
export async function issueToken(db: Db, audience: 'rider' | 'staff', accountId: string, purpose: Purpose) {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + TOKEN_TTL[purpose]);
  if (audience === 'rider') {
    await db
      .delete(riderTokens)
      .where(
        and(eq(riderTokens.userId, accountId), eq(riderTokens.purpose, purpose), isNull(riderTokens.usedAt)),
      );
    await db.insert(riderTokens).values({ userId: accountId, purpose, tokenHash: sha256(token), expiresAt });
  } else {
    await db
      .delete(staffTokens)
      .where(
        and(
          eq(staffTokens.staffAccountId, accountId),
          eq(staffTokens.purpose, purpose),
          isNull(staffTokens.usedAt),
        ),
      );
    await db
      .insert(staffTokens)
      .values({ staffAccountId: accountId, purpose, tokenHash: sha256(token), expiresAt });
  }
  return token;
}

/**
 * Marks the token used and returns its account id, or null. One UPDATE with every condition in its WHERE,
 * so two concurrent requests with the same token cannot both succeed. Tokens never cross audiences: each
 * audience has its own table.
 */
export async function consumeToken(db: Db, audience: 'rider' | 'staff', token: string, purpose: Purpose) {
  const hash = sha256(token);
  if (audience === 'rider') {
    const [row] = await db
      .update(riderTokens)
      .set({ usedAt: sql`now()` })
      .where(
        and(
          eq(riderTokens.tokenHash, hash),
          eq(riderTokens.purpose, purpose),
          isNull(riderTokens.usedAt),
          gt(riderTokens.expiresAt, sql`now()`),
        ),
      )
      .returning({ accountId: riderTokens.userId });
    return row?.accountId ?? null;
  }
  const [row] = await db
    .update(staffTokens)
    .set({ usedAt: sql`now()` })
    .where(
      and(
        eq(staffTokens.tokenHash, hash),
        eq(staffTokens.purpose, purpose),
        isNull(staffTokens.usedAt),
        gt(staffTokens.expiresAt, sql`now()`),
      ),
    )
    .returning({ accountId: staffTokens.staffAccountId });
  return row?.accountId ?? null;
}

export const invalidToken = () =>
  new AppError(400, 'invalid_token', 'This link is invalid or has expired. Please ask for a new one.');

export const tokenBody = z.object({ token: z.string().min(10).max(200) });

/** Pagination (API_DESIGN §3): ?page= and ?perPage= (default 20, max 100). */
export const pageQuery = {
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(20),
};
export const pageMeta = z.object({ page: z.number(), perPage: z.number(), total: z.number() });
