import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';

// The one way to get a Drizzle handle. `casing` must match drizzle.config.ts, or queries would use
// camelCase column names that the snake_case migrations never created.
export const orm = (client: pg.Pool | pg.PoolClient | pg.Client) => drizzle({ client, casing: 'snake_case' });

export function createDatabase(connectionString: string) {
  const pool = new pg.Pool({
    connectionString,
    max: 10,
    // Protects the API from runaway queries and forgotten transactions (SECURITY_ARCHITECTURE §7).
    statement_timeout: 5_000,
    idle_in_transaction_session_timeout: 10_000,
  });
  return { pool, db: orm(pool) };
}

export type Database = ReturnType<typeof createDatabase>;

/** A Drizzle handle or a transaction on it: services accept either, so callers choose the transaction. */
type Orm = ReturnType<typeof orm>;
export type Db = Orm | Parameters<Parameters<Orm['transaction']>[0]>[0];
