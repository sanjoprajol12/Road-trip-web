import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { hashIp, recordAudit } from '../src/common/audit/audit.js';
import { orm } from '../src/database/client.js';
import { testEnv } from './helpers.js';

const env = testEnv();
const app = new pg.Pool({ connectionString: env.DATABASE_URL, max: 2 });
const owner = new pg.Pool({ connectionString: process.env.MIGRATION_DATABASE_URL, max: 1 });
afterAll(() => Promise.all([app.end(), owner.end()]));

// Runs fn in a transaction that is always rolled back, so tests leave no rows behind.
async function inRollback(pool: pg.Pool, fn: (c: pg.PoolClient) => Promise<void>) {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await fn(c);
  } finally {
    await c.query('rollback');
    c.release();
  }
}
const pgCode = async (p: Promise<unknown>) =>
  await p.then(
    () => 'no error',
    (e: { code?: string }) => e.code,
  );

describe('least privilege for the app role (X3, TD-05)', () => {
  it('cannot run DDL', async () => {
    expect(await pgCode(app.query('create table t_should_fail (x int)'))).toBe('42501');
    expect(await pgCode(app.query('alter table audit_logs add column x int'))).toBe('42501');
  });

  it('is not a superuser and cannot create roles or databases', async () => {
    const { rows } = await app.query(
      'select rolsuper, rolcreaterole, rolcreatedb, rolbypassrls from pg_roles where rolname = current_user',
    );
    expect(rows[0]).toEqual({
      rolsuper: false,
      rolcreaterole: false,
      rolcreatedb: false,
      rolbypassrls: false,
    });
  });
});

describe('audit_logs is append-only (H7)', () => {
  it('the app role can insert and read through the audit service, with the IP stored only as an HMAC', async () => {
    await inRollback(app, async (c) => {
      const db = orm(c);
      await recordAudit(
        db,
        {
          actor: { type: 'system' },
          action: 'test.recorded',
          subject: { type: 'test', id: '1' },
          data: { a: 1 },
          ip: '203.0.113.9',
          requestId: 'req-1',
        },
        env.IP_HMAC_SECRET,
      );
      const rows = await db.execute(
        sql`select actor_type, action, data, ip_hmac from audit_logs where request_id = 'req-1'`,
      );
      expect(rows.rows[0]).toEqual({
        actor_type: 'system',
        action: 'test.recorded',
        data: { a: 1 },
        ip_hmac: hashIp('203.0.113.9', env.IP_HMAC_SECRET),
      });
      expect(JSON.stringify(rows.rows[0])).not.toContain('203.0.113.9');
    });
  });

  it('the database refuses malformed entries', async () => {
    await inRollback(app, async (c) => {
      expect(
        await pgCode(c.query(`insert into audit_logs (actor_type, action) values ('rider', 'x.y')`)),
      ).toBe('23514');
    });
    await inRollback(app, async (c) => {
      expect(
        await pgCode(c.query(`insert into audit_logs (actor_type, action) values ('system', 'Not Dotted')`)),
      ).toBe('23514');
    });
  });

  it('the app role cannot update, delete or truncate audit rows', async () => {
    expect(await pgCode(app.query(`update audit_logs set action = 'x.y'`))).toBe('42501');
    expect(await pgCode(app.query('delete from audit_logs'))).toBe('42501');
    expect(await pgCode(app.query('truncate audit_logs'))).toBe('42501');
  });

  it('even the owner role is stopped by the trigger', async () => {
    await inRollback(owner, async (c) => {
      await c.query(`insert into audit_logs (actor_type, action) values ('system', 'test.owner')`);
      expect(
        await pgCode(
          c.query(`savepoint s; update audit_logs set action = 'test.changed' where action = 'test.owner'`),
        ),
      ).toBe('42501');
      await c.query('rollback to savepoint s');
      expect(await pgCode(c.query(`savepoint s2; delete from audit_logs where action = 'test.owner'`))).toBe(
        '42501',
      );
      await c.query('rollback to savepoint s2');
      expect(await pgCode(c.query('savepoint s3; truncate audit_logs'))).toBe('42501');
    });
  });
});
