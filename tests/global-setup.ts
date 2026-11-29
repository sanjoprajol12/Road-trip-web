import { runMigrations } from '../src/database/migrate.js';

// Brings the test database to the current schema before any test runs (owner role, test database only).
export default async function setup() {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error('MIGRATION_DATABASE_URL is not set: copy .env.test.example to .env.test');
  if (!/\/myridenepal_test(\?|$)/.test(url))
    throw new Error('Migrations in tests only run on myridenepal_test');
  await runMigrations(url);
}
