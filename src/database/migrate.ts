import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { pathToFileURL } from 'node:url';
import pg from 'pg';

// Applies database/migrations with the OWNER role. MIGRATION_DATABASE_URL exists only in the deploy step
// and in local .env.migrate / .env.test files, never in the running API's environment (TD-05).
export async function runMigrations(connectionString: string) {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await migrate(drizzle({ client }), { migrationsFolder: 'database/migrations' });
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) {
    console.error('MIGRATION_DATABASE_URL is not set (owner role connection).');
    process.exit(1);
  }
  runMigrations(url).then(
    () => console.log('migrations applied'),
    (err: unknown) => {
      console.error(err);
      process.exit(1);
    },
  );
}
