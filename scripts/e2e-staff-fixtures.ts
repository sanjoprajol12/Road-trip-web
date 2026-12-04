// E2E-only staff fixtures for the staff portal's browser tests (S1.2, owner decision C2, 2026-11-29).
//
//   npm run e2e:staff-fixtures -- --out /tmp/somewhere/staff.json --sets chromium,firefox,mobile
//
// Refuses every database except myridenepal_e2e. Writes one JSON file, mode 0600, that must not exist
// yet and must be outside any git repository. Prints only the path and counts, never a secret. The file
// holds 15-minute set-up links, an invitation token, a TOTP secret and recovery codes for throwaway
// accounts on the E2E database, and (S1.2b) a 30-minute password reset token; the browser-test teardown
// deletes it. Never upload it or commit it.
//
// S1.3 (owner decision F3, 2026-11-30) adds per browser project: an enrolled administrator (the staff screens
// need roles.manage and every other permission), two enrolled target staff members to act on, and two riders.
// Riders are inserted directly (test data only): confirmed email, the run's throwaway password.
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { eq, sql } from 'drizzle-orm';
import { loadEnv } from '../src/config/env.js';
import { createDatabase } from '../src/database/client.js';
import { createStaffAccount, issueStaffEnrolmentLink } from '../src/modules/admin/console.js';
import {
  roles,
  staffAccounts,
  staffInvitationRoles,
  staffInvitations,
  staffRecoveryCodes,
  users,
} from '../src/modules/auth/auth.tables.js';
import {
  encrypt,
  newRecoveryCodes,
  newTotpSecret,
  normaliseRecoveryCode,
  randomToken,
  sha256,
} from '../src/modules/auth/crypto.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { issueToken } from '../src/modules/auth/support.js';

const { values } = parseArgs({ options: { out: { type: 'string' }, sets: { type: 'string' } } });
const env = loadEnv();

if (new URL(env.DATABASE_URL).pathname !== '/myridenepal_e2e')
  throw new Error('e2e-staff-fixtures only runs against the myridenepal_e2e database');
if (!values.out) throw new Error('--out <file> is required');
const out = resolve(values.out);
for (let dir = dirname(out); ; dir = dirname(dir)) {
  if (existsSync(join(dir, '.git'))) throw new Error(`--out must be outside any git repository (${dir})`);
  if (dir === dirname(dir)) break;
}
const sets = (values.sets ?? 'chromium,firefox,mobile').split(',').filter(Boolean);
const PASSWORD = `e2e ${randomToken()}`; // one throwaway password for every fixture account of this run
const run = randomToken()
  .slice(0, 8)
  .toLowerCase()
  .replace(/[^a-z0-9]/g, 'x');

const { db, pool } = createDatabase(env.DATABASE_URL);
try {
  const [moderator] = await db.select().from(roles).where(eq(roles.slug, 'moderator'));
  if (!moderator) throw new Error('the moderator role is missing: run the E2E migrations first');
  const email = (set: string, what: string) => `e2e-${run}-${set}-${what}@example.test`;
  const create = (set: string, what: string, roleSlugs = ['moderator']) =>
    createStaffAccount(
      db,
      { email: email(set, what), name: `E2E ${what}`, password: PASSWORD, roleSlugs },
      env.IP_HMAC_SECRET,
    );
  const riderHash = await hashPassword(PASSWORD);
  /** A rider with a confirmed email (test data only). */
  async function rider(set: string, what: string) {
    const [u] = await db
      .insert(users)
      .values({
        email: email(set, what),
        passwordHash: riderHash,
        displayName: `E2E ${what}`,
        emailVerifiedAt: sql`now()`,
      })
      .returning();
    return { id: u!.id, email: u!.email, displayName: u!.displayName };
  }
  /** A staff account enrolled directly, with what the browser tests need to sign in as it. */
  async function enrolledStaff(set: string, what: string, roleSlugs?: string[]) {
    const a = await create(set, what, roleSlugs);
    return { id: a.id, email: a.email, name: a.name, ...(await enrolDirectly(a.id)) };
  }

  /** Enrols a fixture account directly (test data only): a TOTP secret and 10 recovery codes. */
  async function enrolDirectly(staffId: string) {
    const secret = newTotpSecret();
    const recoveryCodes = newRecoveryCodes();
    await db.transaction(async (tx) => {
      await tx
        .update(staffAccounts)
        .set({ mfaSecretEnc: encrypt(secret, env.MFA_ENCRYPTION_KEY), mfaEnrolledAt: sql`now()` })
        .where(eq(staffAccounts.id, staffId));
      await tx
        .insert(staffRecoveryCodes)
        .values(
          recoveryCodes.map((c) => ({ staffAccountId: staffId, codeHash: sha256(normaliseRecoveryCode(c)) })),
        );
    });
    return { secret, recoveryCodes };
  }

  const fixtures: Record<string, unknown> = {};
  for (const set of sets) {
    // Never enrolled, with a set-up link.
    const enrol = await create(set, 'enrol');
    const enrolLink = await issueStaffEnrolmentLink(db, enrol.email, env.IP_HMAC_SECRET);
    // Never enrolled, no link: proves a password alone gets no session.
    const pending = await create(set, 'pending');
    // Enrolled directly (test data only), for password + code and recovery-code sign-in.
    const enrolled = await create(set, 'enrolled');
    const { secret, recoveryCodes } = await enrolDirectly(enrolled.id);
    // Enrolled, with a 30-minute password reset token (S1.2b): its password changes during the run.
    const resettable = await create(set, 'reset');
    const resettableMfa = await enrolDirectly(resettable.id);
    const resetToken = await issueToken(db, 'staff', resettable.id, 'password_reset');
    // Enrolled, for the password change journey (its password changes during the run).
    const changer = await create(set, 'changer');
    const changerMfa = await enrolDirectly(changer.id);
    // An open invitation (72 h), sent by the enrolled account.
    const invitationToken = randomToken();
    const [inv] = await db
      .insert(staffInvitations)
      .values({
        email: email(set, 'invitee'),
        name: 'E2E invitee',
        tokenHash: sha256(invitationToken),
        invitedByStaffId: enrolled.id,
        expiresAt: new Date(Date.now() + 72 * 3_600_000),
      })
      .returning();
    await db.insert(staffInvitationRoles).values({ invitationId: inv!.id, roleId: moderator.id });
    // S1.3 (F3): an administrator, two target staff members and two riders.
    const admin = await enrolledStaff(set, 'admin', ['admin']);
    const staffAdmin = await enrolledStaff(set, 'staff-admin', ['admin']);
    const staffActionsAdmin = await enrolledStaff(set, 'staff-actions-admin', ['admin']);
    const targets = [await enrolledStaff(set, 'target-1'), await enrolledStaff(set, 'target-2')];
    const riders = [await rider(set, 'rider-1'), await rider(set, 'rider-2')];

    fixtures[set] = {
      password: PASSWORD,
      enrol: { email: enrol.email, name: enrol.name, link: enrolLink },
      pending: { email: pending.email },
      enrolled: { email: enrolled.email, name: enrolled.name, secret, recoveryCodes },
      invitation: { email: inv!.email, token: invitationToken },
      reset: { email: resettable.email, name: resettable.name, token: resetToken, ...resettableMfa },
      changer: { email: changer.email, name: changer.name, ...changerMfa },
      admin,
      staffAdmin,
      staffActionsAdmin,
      targets,
      riders,
    };
  }
  writeFileSync(out, JSON.stringify({ createdAt: new Date().toISOString(), sets: fixtures }), {
    mode: 0o600,
    flag: 'wx',
  });
  console.log(`staff fixtures for ${sets.length} browser project(s) written to ${out} (mode 0600)`);
} finally {
  await pool.end();
}
