import { eq, inArray } from 'drizzle-orm';
import { recordAudit } from '../../common/audit/audit.js';
import type { Db } from '../../database/client.js';
import { roles, staffAccountRoles, staffAccounts } from '../auth/auth.tables.js';
import { clearStaffMfa, issueEnrolmentToken, lockStaff } from '../auth/enrolment.js';
import { hashPassword, passwordSchema } from '../auth/password.js';

// Server-side staff account operations for the console command (SA-3: staff accounts come only from an
// invitation or this command). Never reachable over HTTP.

export async function createStaffAccount(
  db: Db,
  input: { email: string; name: string; password: string; roleSlugs: string[] },
  ipSecret: string,
) {
  const policy = passwordSchema.safeParse(input.password);
  if (!policy.success) throw new Error(`Password: ${policy.error.issues.map((i) => i.message).join(' ')}`);
  const passwordHash = await hashPassword(input.password);
  return db.transaction(async (tx) => {
    const found = input.roleSlugs.length
      ? await tx.select().from(roles).where(inArray(roles.slug, input.roleSlugs))
      : [];
    if (found.length !== input.roleSlugs.length)
      throw new Error(`Unknown role in: ${input.roleSlugs.join(', ')}`);
    const [a] = await tx
      .insert(staffAccounts)
      .values({ email: input.email.toLowerCase(), name: input.name, passwordHash })
      .returning();
    if (found.length)
      await tx.insert(staffAccountRoles).values(found.map((r) => ({ staffAccountId: a!.id, roleId: r.id })));
    await recordAudit(
      tx,
      {
        actor: { type: 'system' },
        action: 'staff.created_by_console',
        subject: { type: 'staff_account', id: a!.id },
        data: { roles: input.roleSlugs },
      },
      ipSecret,
    );
    return a!;
  });
}

const staffIdByEmail = async (db: Db, email: string) => {
  const [a] = await db
    .select({ id: staffAccounts.id })
    .from(staffAccounts)
    .where(eq(staffAccounts.email, email.toLowerCase()));
  if (!a) throw new Error(`No staff account for ${email}`);
  return a.id;
};

const linkIssued = (staffId: string) =>
  ({
    actor: { type: 'system' },
    action: 'staff.mfa_enrolment_link_issued',
    subject: { type: 'staff_account', id: staffId },
    data: { channel: 'console' },
  }) as const;

/**
 * A one-time MFA enrolment link token (15 min) for an active account that has not enrolled yet. The
 * plaintext is returned only for the operator's terminal; only its hash is stored.
 */
export async function issueStaffEnrolmentLink(db: Db, email: string, ipSecret: string) {
  const id = await staffIdByEmail(db, email);
  return db.transaction(async (tx) => {
    const a = (await lockStaff(tx, id))!;
    if (a.status !== 'active') throw new Error(`${a.email} is ${a.status}; reactivate it first`);
    if (a.mfaEnrolledAt) throw new Error(`${a.email} has already enrolled; use reset-mfa for a lost device`);
    const token = await issueEnrolmentToken(tx, a.id);
    await recordAudit(tx, linkIssued(a.id), ipSecret);
    return token;
  });
}

/** Lost authenticator: clears MFA, ends every session, and returns a new enrolment link token (null if inactive). */
export async function resetStaffMfa(db: Db, email: string, ipSecret: string) {
  const id = await staffIdByEmail(db, email);
  return db.transaction(async (tx) => {
    const a = (await lockStaff(tx, id))!;
    await clearStaffMfa(tx, a.id);
    await recordAudit(
      tx,
      { actor: { type: 'system' }, action: 'staff.mfa_reset', subject: { type: 'staff_account', id: a.id } },
      ipSecret,
    );
    if (a.status !== 'active') return null; // cleared; a link only for an active account
    const token = await issueEnrolmentToken(tx, a.id);
    await recordAudit(tx, linkIssued(a.id), ipSecret);
    return token;
  });
}
