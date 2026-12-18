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
import { destinations } from '../src/modules/destinations/destinations.table.js';
import { roads, segments, services } from '../src/modules/roads/roads.table.js';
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
  'ridepack',
  'experience',
  'draft',
  'journey',
  'observation',
  'serviceflag',
  'inboxprefs',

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
  // One reusable public route in the isolated browser database.
  if (process.env.E2E_TRIP_ROUTE === '1')
    await db.transaction(async (tx) => {
      const [road] = await tx
        .insert(roads)
        .values({ name: '001 Map fixture', slug: 'e2e-trip-map', difficulty: 'easy', published: true })
        .onConflictDoNothing()
        .returning();
      const [match] = await tx
        .insert(roads)
        .values({ name: 'Fixture recommendation', slug: 'e2e-match', difficulty: 'easy', published: true })
        .onConflictDoNothing()
        .returning();
      if (match) {
        const [a, b] = await tx
          .insert(destinations)
          .values(
            ['Match origin', 'Match end'].map((name, i) => ({
              name,
              slug: 'e2e-match-' + i,
              province: 'Bagmati',
              district: 'Kathmandu',
              locality: name,
              latitude: 27.7,
              longitude: 85.3 + i * 0.01,
              description: 'Browser test',
              facts: [],
              published: true,
            })),
          )
          .returning();
        await tx.insert(segments).values({
          routeId: match.id,
          position: 0,
          origin: a!.id,
          end: b!.id,
          km: 12,
          minutes: 40,
          surface: 'Paved',
          track: [],
        });
      }
      if (!road) return;
      const points = await tx
        .insert(destinations)
        .values(
          ['Ridge', 'Valley', 'Lake'].map((name, i) => ({
            name,
            slug: 'e2e-trip-map-' + i,
            province: 'Bagmati',
            district: 'Kathmandu',
            locality: name,
            latitude: 27.7,
            longitude: 85.3 + i * 0.01,
            description: 'Trip browser fixture',
            facts: [],
            published: true,
          })),
        )
        .returning();
      await tx.insert(services).values({
        name: 'Fixture fuel stop',
        kind: 'fuel',
        destinationId: points[1]!.id,
        latitude: 27.7,
        longitude: 85.31,
        source: 'Fixture register',
        confirmed: '2024-01-01',
      });
      await tx.insert(segments).values(
        [0, 1].map((position) => ({
          routeId: road.id,
          position,
          origin: points[position]!.id,
          end: points[position + 1]!.id,
          km: 2,
          minutes: position ? 12 : null,
          surface: 'Gravel',
          track: position
            ? []
            : ([
                [85.3, 27.7],
                [85.305, 27.704],
                [85.31, 27.7],
              ] as [number, number][]),
        })),
      );
    });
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
