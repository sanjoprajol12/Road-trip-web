import { defineConfig } from 'drizzle-kit';

// `drizzle-kit generate` only reads the TypeScript schema; it never connects. Migrations are applied by
// src/database/migrate.ts with the owner role (TD-05), never by drizzle-kit.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/database/schema.ts',
  out: './database/migrations',
  casing: 'snake_case',
});
