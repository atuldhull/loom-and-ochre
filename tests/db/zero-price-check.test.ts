import { dbUnpooled, pools } from '@repo/db';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

import { makeProductFixture } from './helpers/product-fixture';

/**
 * Phase 33a AC 8 — the DATABASE layer of "a price is more than zero", proven against a real
 * Postgres with RAW SQL that bypasses the ORM (§24.4.4 step 3(d), NN-12; the `CHECK` is phase 4b's
 * `chk_variant_price_price_minor_positive`). Inheriting a constraint is not the same as having
 * tested it — this file is why the layer is real. No migration was written in 33a: the column
 * `"costFloorMinor"` and the `CHECK ("priceMinor" > 0)` already existed (schema `db/schema/
 * catalogue.ts`, migrations 0005/0006), closing PRD assumption A-24-1.
 *
 * Identifiers are quoted PascalCase/camelCase — the table is `"VariantPrice"`, the column
 * `"priceMinor"`. There is no snake_case `variant_price` table (the prompt's SQL was wrong; the
 * disk wins).
 */

/** The SQLSTATE Postgres raises on a CHECK violation, walked out of any driver wrapping. */
function pgCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current !== null && current !== undefined; depth += 1) {
    const candidate = current as { code?: unknown; cause?: unknown };
    if (typeof candidate.code === 'string') return candidate.code;
    current = candidate.cause;
  }
  return undefined;
}

async function expectCheckViolation(run: () => Promise<unknown>): Promise<void> {
  try {
    await run();
    expect.unreachable('the CHECK ("priceMinor" > 0) must refuse a non-positive price');
  } catch (error) {
    expect(pgCode(error)).toBe('23514'); // check_violation
  }
}

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('VariantPrice refuses a non-positive price at the database (AC 8)', () => {
  it('a raw UPDATE … SET "priceMinor" = 0 raises the CHECK, and the row is unchanged', async () => {
    const fixture = await makeProductFixture({ status: 'DRAFT', priceMinor: 840_000n });
    try {
      const id = fixture.ids.variantPriceId;

      await expectCheckViolation(() =>
        dbUnpooled.execute(sql`UPDATE "VariantPrice" SET "priceMinor" = 0 WHERE "id" = ${id}`),
      );
      await expectCheckViolation(() =>
        dbUnpooled.execute(sql`UPDATE "VariantPrice" SET "priceMinor" = -100 WHERE "id" = ${id}`),
      );

      // The refused UPDATEs wrote nothing — the price is still what the fixture set.
      const after = await dbUnpooled.execute(
        sql`SELECT "priceMinor" FROM "VariantPrice" WHERE "id" = ${id}`,
      );
      const row = (after.rows as unknown as readonly { priceMinor: bigint | string }[])[0];
      expect(BigInt(row!.priceMinor)).toBe(840_000n);
    } finally {
      await fixture.cleanup();
    }
  });
});
