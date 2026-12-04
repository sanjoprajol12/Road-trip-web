import { createHmac } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Store } from 'express-rate-limit';
import type { Db } from '../database/client.js';

export class PostgresRateLimitStore implements Store {
  readonly localKeys = false;
  readonly prefix: string;

  constructor(
    private readonly db: Db,
    scope: string,
    private readonly secret: string,
    private readonly windowMs: number,
  ) {
    this.prefix = `${scope}:`;
  }

  private key(value: string) {
    return createHmac('sha256', this.secret).update(this.prefix).update(value).digest('hex');
  }

  private interval() {
    return sql`(${this.windowMs}::double precision * interval '1 millisecond')`;
  }

  private windowStart() {
    return sql`date_bin(${this.interval()}, statement_timestamp(), timestamptz 'epoch')`;
  }

  async increment(key: string) {
    const result = await this.db.execute<{ hits: number; reset_ms: number }>(sql`
      WITH bucket AS (SELECT ${this.windowStart()} AS start)
      INSERT INTO rate_limit_hits (key, window_start, window_end, hits)
      SELECT ${this.key(key)}, start, start + ${this.interval()}, 1 FROM bucket
      ON CONFLICT (key, window_start) DO UPDATE SET hits = rate_limit_hits.hits + 1
      RETURNING hits, (extract(epoch FROM window_end) * 1000)::double precision AS reset_ms
    `);
    const row = result.rows[0]!;
    return { totalHits: row.hits, resetTime: new Date(row.reset_ms) };
  }

  async decrement(key: string) {
    await this.db.execute(sql`
      UPDATE rate_limit_hits SET hits = greatest(hits - 1, 0)
      WHERE key = ${this.key(key)} AND window_start = ${this.windowStart()}
    `);
  }

  async resetKey(key: string) {
    await this.db.execute(sql`DELETE FROM rate_limit_hits WHERE key = ${this.key(key)}`);
  }
}

export async function clearExpiredRateLimits(db: Db) {
  await db.execute(sql`DELETE FROM rate_limit_hits WHERE window_end <= statement_timestamp()`);
}
