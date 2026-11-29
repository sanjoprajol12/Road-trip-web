import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import type { Express } from 'express';
import request from 'supertest';
import type { MailMessage } from '../src/common/mail.js';
import type { Db } from '../src/database/client.js';
import { staffAccounts } from '../src/modules/auth/auth.tables.js';
import { currentStep, totpAt } from '../src/modules/auth/crypto.js';

export const PASSWORD = 'correct horse battery staple';
export const uniqueEmail = (prefix: string) => `${prefix}-${randomUUID().slice(0, 8)}@example.test`;

/** A browser stand-in: keeps cookies (with their Path) and sends the CSRF token on unsafe requests. */
export function browser(app: Express) {
  const agent = request.agent(app);
  const c = {
    agent,
    csrf: '',
    get: (path: string) => agent.get(path),
    send(method: 'post' | 'put' | 'patch' | 'delete', path: string, body?: object) {
      const r = agent[method](path).set('x-csrf-token', c.csrf);
      return body ? r.send(body) : r;
    },
    post: (path: string, body?: object) => c.send('post', path, body),
    put: (path: string, body?: object) => c.send('put', path, body),
    patch: (path: string, body?: object) => c.send('patch', path, body),
    delete: (path: string) => c.send('delete', path),
    /** Keeps the CSRF token a response returned (sign-in, rotation). */
    keep<T extends { body: { data?: { csrfToken?: string | null } } }>(res: T): T {
      if (res.body.data?.csrfToken) c.csrf = res.body.data.csrfToken;
      return res;
    },
  };
  return c;
}

export function tokenFrom(mails: MailMessage[], to: string, path: string) {
  const mail = mails.filter((m) => m.to === to && m.text.includes(path)).at(-1);
  if (!mail) throw new Error(`no ${path} email to ${to}`);
  return decodeURIComponent(/#token=([^\s]+)/.exec(mail.text)![1]!);
}

export function cookieOf(res: { headers: Record<string, unknown> }, name: string) {
  const all = (res.headers['set-cookie'] as string[] | undefined) ?? [];
  return all.find((c) => c.startsWith(`${name}=`));
}

/** A fresh TOTP code. Clears the replay marker first so consecutive sign-ins in one 30 s step work. */
export async function totpFor(db: Db, staffId: string, secret: string) {
  await db.update(staffAccounts).set({ mfaLastStep: null }).where(eq(staffAccounts.id, staffId));
  return totpAt(secret, currentStep());
}

/** Moves one account's session expiry into the past (sessions are per account, so parallel files are safe). */
export function expireSessions(
  db: Db,
  audience: 'rider' | 'staff',
  accountId: string,
  column: 'idle' | 'absolute',
) {
  const [table, owner] =
    audience === 'rider' ? ['rider_sessions', 'user_id'] : ['staff_sessions', 'staff_account_id'];
  return db.execute(
    sql`update ${sql.identifier(table)} set ${sql.identifier(`${column}_expires_at`)} = now() - interval '1 second' where ${sql.identifier(owner)} = ${accountId}`,
  );
}
