// E2E-only rider fixtures for the public website's browser tests (S1.4, owner decision 2026-12-03: "E2E rider
// fixtures"). Registration is limited to 5 per hour per IP, so the browser tests register through the API only
// in the sign-up journey; every other test uses riders made here. The limit itself is unchanged.
//
//   npm run e2e:rider-fixtures -- --out <file outside the repositories> --sets chromium,firefox,mobile
//
// Same safeguards as the staff fixtures: refuses every database but myridenepal_e2e; writes one JSON file that
// must not exist yet and must be outside any git repository, with mode 0600; prints only the path and counts.
// The file holds one throwaway password for throwaway accounts on the E2E database; the browser-test teardown
// deletes it. Never upload it or commit it.
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { sql } from 'drizzle-orm';
import { loadEnv } from '../src/config/env.js';
import { createDatabase } from '../src/database/client.js';
import { users } from '../src/modules/auth/auth.tables.js';
import { randomToken } from '../src/modules/auth/crypto.js';
import { hashPassword } from '../src/modules/auth/password.js';

const { values } = parseArgs({ options: { out: { type: 'string' }, sets: { type: 'string' } } });
const env = loadEnv();

if (new URL(env.DATABASE_URL).pathname !== '/myridenepal_e2e')
  throw new Error('e2e-rider-fixtures only runs against the myridenepal_e2e database');
if (!values.out) throw new Error('--out <file> is required');
const out = resolve(values.out);
for (let dir = dirname(out); ; dir = dirname(dir)) {
  if (existsSync(join(dir, '.git'))) throw new Error(`--out must be outside any git repository (${dir})`);
  if (dir === dirname(dir)) break;
}
const sets = (values.sets ?? 'chromium,firefox,mobile').split(',').filter(Boolean);
const PASSWORD = `e2e ${randomToken()}`; // one throwaway password for every fixture rider of this run
const run = randomToken()
  .slice(0, 8)
  .toLowerCase()
  .replace(/[^a-z0-9]/g, 'x');

// The riders each browser project gets. Names say what a test may do with them; add a name when a part needs
// one, so tests never share a rider whose state another test changes.
const CONFIRMED = [
  'header',
  'existing',
  'signin',
  'next',
  'reset',
  'profile',
  'taken',
  'changer',
  'devices',
  'activity',
] as const;
const DEACTIVATED = ['deactivated'] as const; // S1.4-P4: the sign-in refusal for a closed account
const UNCONFIRMED = ['unconfirmed'] as const; // S1.4-P3: email not confirmed yet (banner, resend, confirm)

const { db, pool } = createDatabase(env.DATABASE_URL);
try {
  const passwordHash = await hashPassword(PASSWORD);
  const fixtures: Record<string, unknown> = {};
  for (const set of sets) {
    const riders: Record<
      string,
      { id: string; email: string; displayName: string; username: string | null }
    > = {};
    const takenUsername = `e2e_${run}_${set}`.slice(0, 30);
    for (const what of [...CONFIRMED, ...DEACTIVATED, ...UNCONFIRMED]) {
      const deactivated = (DEACTIVATED as readonly string[]).includes(what);
      const unconfirmed = (UNCONFIRMED as readonly string[]).includes(what);
      const [u] = await db
        .insert(users)
        .values({
          email: `e2e-${run}-${set}-${what}@example.test`,
          passwordHash,
          displayName: `E2E ${what}`,
          // S1.4-P6: a username another rider then tries to take (unique per run and browser project).
          ...(what === 'taken' && { username: takenUsername }),
          emailVerifiedAt: unconfirmed ? null : sql`now()`,
          ...(deactivated && { status: 'deactivated' as const, statusReason: 'E2E fixture' }),
        })
        .returning();
      riders[what] = { id: u!.id, email: u!.email, displayName: u!.displayName, username: u!.username };
    }
    fixtures[set] = { password: PASSWORD, riders };
  }
  writeFileSync(out, JSON.stringify({ createdAt: new Date().toISOString(), sets: fixtures }), {
    mode: 0o600,
    flag: 'wx',
  });
  console.log(`rider fixtures for ${sets.length} browser project(s) written to ${out} (mode 0600)`);
} finally {
  await pool.end();
}
