import { PgBoss } from 'pg-boss';

// pg-boss over PostgreSQL (TD-13). Its schema is installed by migration 0003 with the owner role, so the
// app role connects with schema creation, migration and index maintenance switched off.
export function createQueue(connectionString: string, opts: { worker: boolean }) {
  return new PgBoss({
    connectionString,
    schema: 'pgboss',
    migrate: false,
    createSchema: false,
    reindex: false,
    // Only the worker supervises queues and runs schedules; the API only sends jobs.
    supervise: opts.worker,
    schedule: opts.worker,
  });
}

export type Queue = ReturnType<typeof createQueue>;
