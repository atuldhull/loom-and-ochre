import { newId } from '@repo/core';
import type { CounterStore } from '@repo/core';
import { sql } from 'drizzle-orm';

import type { db } from '../client';

/**
 * The POSTGRES tier of the fail-closed ADMIN sign-in limiter (phase 30b §2.2/§2.3; `SEC-238`).
 * It is what `apps/console/src/server/rate-limit.ts` falls back TO when Redis is unreachable —
 * Postgres is the system of record; Redis is a fast path and nothing else (`_context.md` §3).
 *
 * ONE STATEMENT, and it must be one: two concurrent sign-in attempts on the same bucket have to
 * serialise on the same row, or the limit is a suggestion. `INSERT … ON CONFLICT DO UPDATE`
 * takes the row lock for us and `RETURNING "count"` hands back the value that was actually
 * written — never a read-then-write, which is the classic way to lose a race here.
 *
 * `bua_app` holds SELECT/INSERT/UPDATE and no DELETE (ALTER DEFAULT PRIVILEGES, phase 4), which
 * is exactly what this needs and nothing more.
 *
 * A failure THROWS. That is load-bearing: the console's limiter reads a throw from this tier,
 * after a throw from Redis, as "both tiers are down" and DENIES. A store that swallowed its own
 * error and returned a low count would open the admin door on a database outage.
 *
 * THERE IS NO DEFAULT INSTANCE HERE, deliberately. `../client` binds itself to `@repo/env`, and
 * the console must not need the storefront's secrets to boot — so the caller passes an executor
 * built from its own env parse. The `import type` above is erased at build time.
 */

/** Anything with drizzle's `execute` — a pooled client, or a test's rolled-back transaction. */
export type Executor = Pick<typeof db, 'execute'>;

type CountRow = { count: number | string };

export function createAdminSignInAttemptStore(database: Executor): CounterStore {
  return {
    name: 'postgres',

    // `windowMs` is part of the `CounterStore` port (Redis needs it for PEXPIRE) but not of this
    // tier: the window start IS half the unique key here, so an old window is a different row.
    async increment(bucketKey: string, windowStartMs: number): Promise<number> {
      const windowStartedAt = new Date(windowStartMs).toISOString();
      const result = await database.execute(sql`
        INSERT INTO "AdminSignInAttempt" ("id", "bucketKey", "windowStartedAt", "count")
        VALUES (${newId()}, ${bucketKey}, ${windowStartedAt}, 1)
        ON CONFLICT ("bucketKey", "windowStartedAt")
        DO UPDATE SET "count" = "AdminSignInAttempt"."count" + 1
        RETURNING "count"
      `);
      const rows = result.rows as CountRow[];
      const row = rows[0];
      // An upsert with RETURNING always yields a row. If it somehow did not, we must NOT report
      // a low count — that would wave the attempt through. Throwing hands the decision to the
      // limiter, which denies.
      if (row === undefined) throw new Error('AdminSignInAttempt upsert returned no row');
      return Number(row.count);
    },
  };
}
