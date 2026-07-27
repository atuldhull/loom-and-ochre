import { db, dbUnpooled, pools } from '@repo/db';
import {
  createAdminSignInAttemptStore,
  type Executor,
} from '@repo/db/repositories/admin-sign-in-attempt';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * Phase 30b §6 — the `AdminSignInAttempt` upsert against a REAL Postgres.
 *
 * The whole point of `INSERT … ON CONFLICT DO UPDATE … RETURNING "count"` is that it holds under
 * concurrency: two sign-in attempts on one bucket must serialise on one row, or the limit is a
 * suggestion. A mock cannot prove that (canon §8, Tests), so this runs on the real database.
 *
 * The concurrency spec must COMMIT — twenty parallel callers inside one rolled-back transaction
 * would serialise on the transaction, not on the row, and would prove nothing. So it uses a
 * bucket key unique to the run and deletes its own rows afterwards, with the superuser
 * connection (`bua_app` deliberately holds no DELETE grant).
 */

const TABLE = 'AdminSignInAttempt';

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

async function cleanUp(bucketKey: string): Promise<void> {
  await dbUnpooled.execute(sql.raw(`DELETE FROM "${TABLE}" WHERE "bucketKey" = '${bucketKey}'`));
}

describe('the AdminSignInAttempt counter (phase 30b §2.2)', () => {
  it('given repeated increments on one bucket and window, then the count rises by exactly one each time', async () => {
    const bucketKey = `admin:signin:TEST:sequential-${String(Date.now())}`;
    const store = createAdminSignInAttemptStore(db);
    const windowStart = Date.parse('2026-07-21T10:00:00.000Z');
    try {
      expect(await store.increment(bucketKey, windowStart, 900_000)).toBe(1);
      expect(await store.increment(bucketKey, windowStart, 900_000)).toBe(2);
      expect(await store.increment(bucketKey, windowStart, 900_000)).toBe(3);
      // A different window is a different row and starts again — fixed windows, not sliding.
      expect(await store.increment(bucketKey, windowStart + 900_000, 900_000)).toBe(1);
    } finally {
      await cleanUp(bucketKey);
    }
  });

  it('given 20 concurrent callers on one bucket, then they get 20 DISTINCT counts — no lost update', async () => {
    const bucketKey = `admin:signin:TEST:concurrent-${String(Date.now())}`;
    const store = createAdminSignInAttemptStore(db);
    const windowStart = Date.parse('2026-07-21T11:00:00.000Z');
    try {
      const counts = await Promise.all(
        Array.from({ length: 20 }, () => store.increment(bucketKey, windowStart, 900_000)),
      );

      expect(new Set(counts).size).toBe(20);
      expect([...counts].sort((a, b) => a - b)).toEqual(
        Array.from({ length: 20 }, (_, index) => index + 1),
      );

      const result = await db.execute(
        sql`SELECT "count" FROM "AdminSignInAttempt" WHERE "bucketKey" = ${bucketKey}`,
      );
      const rows = result.rows as { count: number | string }[];
      expect(rows).toHaveLength(1);
      expect(Number(rows[0]?.count)).toBe(20);
    } finally {
      await cleanUp(bucketKey);
    }
  });

  it('given the unique constraint, then it is on (bucketKey, windowStartedAt) — the ON CONFLICT target', async () => {
    const result = await db.execute(sql`
      SELECT conname, pg_get_constraintdef(oid) AS definition
      FROM pg_constraint
      WHERE conrelid = '"AdminSignInAttempt"'::regclass AND contype = 'u'
    `);
    const rows = result.rows as { conname: string; definition: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]?.conname).toBe('uq_admin_sign_in_attempt_bucket_key_window_started_at');
    expect(rows[0]?.definition).toBe('UNIQUE ("bucketKey", "windowStartedAt")');
  });

  it('given Session, then lastSeenAt exists as timestamptz NOT NULL DEFAULT now() (SEC-ADM-03)', async () => {
    const result = await db.execute(sql`
      SELECT data_type, is_nullable, column_default
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'Session' AND column_name = 'lastSeenAt'
    `);
    const rows = result.rows as {
      data_type: string;
      is_nullable: string;
      column_default: string | null;
    }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]?.data_type).toBe('timestamp with time zone');
    expect(rows[0]?.is_nullable).toBe('NO');
    expect(rows[0]?.column_default).toBe('now()');
  });

  it('given an upsert that somehow returns no row, then it throws rather than reporting a low count', async () => {
    const emptyExecutor = { execute: () => Promise.resolve({ rows: [] }) };
    const store = createAdminSignInAttemptStore(emptyExecutor as unknown as Executor);
    await expect(store.increment('admin:signin:TEST:none', Date.now(), 900_000)).rejects.toThrow(
      'AdminSignInAttempt upsert returned no row',
    );
  });
});
