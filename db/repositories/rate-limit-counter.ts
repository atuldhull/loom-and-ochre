import type { CounterStore } from '@repo/core';
import { sql } from 'drizzle-orm';

import { db } from '../client';

/**
 * The POSTGRES tier of the fail-closed enquiry rate limiter (phase 14e §2C) — the fallback
 * `adapters/upstash/counter.ts` falls back TO.
 *
 * §19.11.1, verbatim: "Rate limiting fails closed for writes (if Redis is unreachable, we fall
 * back to a Postgres counter; if both are down, writes on the guarded endpoints are refused,
 * not waved through)." Redis is the fast path; Postgres is the system of record, as always
 * (_context.md §3).
 *
 * ONE STATEMENT, and it must be one: two concurrent submissions from the same IP have to
 * serialise on the same row, or the limit is a suggestion. `INSERT … ON CONFLICT DO UPDATE`
 * takes the row lock for us and `RETURNING "count"` hands back the value that was actually
 * written — never a read-then-write, which is the classic way to lose a race here.
 *
 * `bua_app` holds SELECT/INSERT/UPDATE and no DELETE (ALTER DEFAULT PRIVILEGES, phase 4), which
 * is exactly what this needs and nothing more.
 *
 * A failure THROWS. That is load-bearing: `createRateLimiter` reads a throw from this tier as
 * "both tiers are down" and REFUSES the write. A store that swallowed its own error and
 * returned 0 would wave the write through, which constraint 6 forbids absolutely.
 */

/** Anything with drizzle's `execute` — the pooled client, or a test's rolled-back transaction. */
export type Executor = Pick<typeof db, 'execute'>;

type CountRow = { count: number | string };

export function createRateLimitCounterStore(database: Executor = db): CounterStore {
  return {
    name: 'postgres',

    // `windowMs` is part of the port (Redis needs it for PEXPIRE) but not of this tier: the
    // window start IS half the primary key here, so an old window is simply a different row.
    async increment(bucketKey: string, windowStartMs: number): Promise<number> {
      const windowStart = new Date(windowStartMs);
      const result = await database.execute(sql`
        INSERT INTO "RateLimitCounter" ("bucketKey", "windowStart", "count")
        VALUES (${bucketKey}, ${windowStart.toISOString()}, 1)
        ON CONFLICT ("bucketKey", "windowStart")
        DO UPDATE SET "count" = "RateLimitCounter"."count" + 1
        RETURNING "count"
      `);
      const rows = result.rows as CountRow[];
      const row = rows[0];
      // An upsert with RETURNING always yields a row. If it somehow did not, we must NOT
      // report a low count — that would wave the write through. Throwing hands the decision
      // to createRateLimiter, which refuses.
      if (row === undefined) throw new Error('RateLimitCounter upsert returned no row');
      return Number(row.count);
    },
  };
}

/** The default instance on the pooled client — this is a request-path write, not a migration. */
export const rateLimitCounterStore: CounterStore = createRateLimitCounterStore();
