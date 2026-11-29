import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Db } from '../../database/client.js';
import { staffAccounts, staffRecoveryCodes, staffSessions, staffTokens } from './auth.tables.js';
import { issueToken } from './support.js';

// Staff MFA first enrolment (STAFF_MFA_ENROLMENT_REMEDIATION.md). A staff account that has never enrolled can
// get a session only from an enrolment link (15 min, single use) or an accepted invitation, never from its
// password. Every operation that issues a link, starts or finishes enrolment, or resets MFA locks the
// account row first, so they run one after another per account and none can leave a stale link, session
// or authenticator usable.

/** Locks one staff account row for the rest of the transaction. Returns undefined if it does not exist. */
export async function lockStaff(tx: Db, staffId: string) {
  const [row] = await tx.select().from(staffAccounts).where(eq(staffAccounts.id, staffId)).for('update');
  return row;
}

/**
 * Issues a new enrolment link token for a locked account: voids older unused links (issueToken) and ends
 * any open enrolment session started from them. Call inside the transaction that holds `lockStaff`.
 */
export async function issueEnrolmentToken(tx: Db, staffId: string) {
  await tx
    .delete(staffSessions)
    .where(and(eq(staffSessions.staffAccountId, staffId), eq(staffSessions.purpose, 'enrol')));
  return issueToken(tx, 'staff', staffId, 'mfa_enrol');
}

/** Removes the authenticator, recovery codes, every session and unused enrolment links of a locked account. */
export async function clearStaffMfa(tx: Db, staffId: string) {
  await tx
    .update(staffAccounts)
    .set({ mfaSecretEnc: null, mfaEnrolledAt: null, mfaLastStep: null, updatedAt: sql`now()` })
    .where(eq(staffAccounts.id, staffId));
  await tx.delete(staffRecoveryCodes).where(eq(staffRecoveryCodes.staffAccountId, staffId));
  await tx.delete(staffSessions).where(eq(staffSessions.staffAccountId, staffId));
  await voidEnrolmentTokens(tx, staffId);
}

export async function voidEnrolmentTokens(tx: Db, staffId: string) {
  await tx
    .delete(staffTokens)
    .where(
      and(
        eq(staffTokens.staffAccountId, staffId),
        eq(staffTokens.purpose, 'mfa_enrol'),
        isNull(staffTokens.usedAt),
      ),
    );
}

/** The link the person opens; the token travels in the fragment, so it never reaches a server log. */
export const enrolmentUrl = (adminUrl: string, token: string) =>
  `${adminUrl}/enrol#token=${encodeURIComponent(token)}`;
