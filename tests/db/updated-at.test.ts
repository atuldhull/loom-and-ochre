import { pools } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * AC 12: set_updated_at() exists and works. Proven on a SCRATCH table inside a rolled-back
 * transaction — no permanent table is created by a test. The inserted row carries a
 * deliberately ancient updatedAt so the trigger's now() (transaction timestamp) is
 * observably different even within a single transaction.
 */
afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('set_updated_at trigger function (AC 12, DM-06)', () => {
  it('given pg_proc, when queried, then the function exists', async () => {
    const result = (await pools.poolUnpooled.query(
      `SELECT count(*)::int AS n FROM pg_proc WHERE proname = 'set_updated_at'`,
    )) as { rows: { n: number }[] };
    expect(result.rows[0]?.n).toBe(1);
  });

  it('given a scratch table with the trigger, when a row is updated, then updatedAt moves', async () => {
    const client = await pools.poolUnpooled.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `CREATE TABLE _scratch_updated_at (
           "id" int PRIMARY KEY,
           "updatedAt" timestamptz NOT NULL DEFAULT '2000-01-01T00:00:00Z'
         )`,
      );
      await client.query(
        `CREATE TRIGGER scratch_set_updated_at
           BEFORE UPDATE ON _scratch_updated_at
           FOR EACH ROW EXECUTE FUNCTION set_updated_at()`,
      );
      await client.query(`INSERT INTO _scratch_updated_at ("id") VALUES (1)`);

      const before = (await client.query(
        `SELECT "updatedAt" FROM _scratch_updated_at WHERE "id" = 1`,
      )) as { rows: { updatedAt: Date }[] };

      await client.query(`UPDATE _scratch_updated_at SET "id" = 1 WHERE "id" = 1`);

      const after = (await client.query(
        `SELECT "updatedAt" FROM _scratch_updated_at WHERE "id" = 1`,
      )) as { rows: { updatedAt: Date }[] };

      const beforeAt = before.rows[0]?.updatedAt;
      const afterAt = after.rows[0]?.updatedAt;
      if (beforeAt === undefined || afterAt === undefined) throw new Error('scratch row missing');

      expect(beforeAt.toISOString()).toBe('2000-01-01T00:00:00.000Z');
      expect(afterAt.getTime()).toBeGreaterThan(beforeAt.getTime());
    } finally {
      await client.query('ROLLBACK'); // the scratch table never existed
      client.release();
    }
  });
});
