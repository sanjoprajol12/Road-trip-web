import { eq, inArray, sql } from 'drizzle-orm';
import { recordAudit } from '../../common/audit/audit.js';
import type { Db } from '../../database/client.js';
import {
  roles,
  staffAccountRoles,
  staffAccounts,
  staffRecoveryCodes,
  staffSessions,
} from '../auth/auth.tables.js';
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

/** Lost authenticator: clears MFA and ends every session; the person enrols again at the next sign-in. */
export async function resetStaffMfa(db: Db, email: string, ipSecret: string) {
  return db.transaction(async (tx) => {
    const [a] = await tx
      .update(staffAccounts)
      .set({ mfaSecretEnc: null, mfaEnrolledAt: null, mfaLastStep: null, updatedAt: sql`now()` })
      .where(eq(staffAccounts.email, email.toLowerCase()))
      .returning();
    if (!a) throw new Error(`No staff account for ${email}`);
    await tx.delete(staffRecoveryCodes).where(eq(staffRecoveryCodes.staffAccountId, a.id));
    await tx.delete(staffSessions).where(eq(staffSessions.staffAccountId, a.id));
    await recordAudit(
      tx,
      { actor: { type: 'system' }, action: 'staff.mfa_reset', subject: { type: 'staff_account', id: a.id } },
      ipSecret,
    );
    return a;
  });
}
