import { dbUnpooled, pools } from '@repo/db';
import { nextHumanCode } from '@repo/db/human-codes';
import type { HumanCodeKind } from '@repo/core';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { runSeedScript, SEED_SEQUENCE_LOCK_KEY } from './run-seed-script';

/**
 * Phase 06b AC 2 — THE COLLISION TEST: after a seed, the REAL `nextHumanCode` (never
 * stubbed) can no longer mint a code the fixtures already own. The seed planted
 * LO-P-0001…0032, LO-COA-0001…0032 and LO-E-0001, and `advanceHumanCodeSequences` (LAST in
 * the seed transaction) moved the sequences past them.
 *
 * Parallel-suite honesty: tests/db/human-codes.test.ts legitimately burns these sequences
 * (burns only INCREASE, so they cannot break the ">= one past the seed" property asserted
 * here), and its phase 06b exact-value tests REWIND them under the shared advisory lock —
 * so the mint below takes the same lock and can never land inside a rewind window. The
 * exact "LO-P-0033" assertions live in that file, where every burner is file-sequential.
 *
 * 06d's ORDER case is SPLIT the same way, but harder: the 5a 1,000-code test in
 * tests/db/human-codes.test.ts RESTARTs order_number_seq and asserts ABSOLUTE numbers
 * WITHOUT taking the advisory lock, so ANY out-of-file ORDER mint can land inside its loop
 * and corrupt it (the 5b/5c trap — proven, not theoretical). This file therefore asserts
 * the ORDER sequence's position READ-ONLY (reading last_value burns nothing), and the real
 * `nextHumanCode(tx, 'ORDER') === 'LO-10002'` mint lives in tests/db/human-codes.test.ts,
 * where every order_number_seq burner is file-sequential. The phase 06d file's §6 asked
 * for the mint HERE — the repo's proven trap rule won; flagged in the phase report.
 */

class RollbackSentinel extends Error {}

/** Mint one real code under the sequence advisory lock, in a rolled-back transaction. */
async function mintUnderLock(kind: HumanCodeKind): Promise<string> {
  let code = '';
  try {
    await dbUnpooled.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${SEED_SEQUENCE_LOCK_KEY})`);
      code = await nextHumanCode(tx, kind);
      throw new RollbackSentinel('roll the test transaction back');
    });
  } catch (error) {
    if (!(error instanceof RollbackSentinel)) throw error;
  }
  return code;
}

/** The positional n at the end of a human code. */
function codeNumber(code: string): number {
  const match = /([0-9]+)$/.exec(code);
  if (match === null) throw new Error(`no trailing number in ${code}`);
  return Number(match[1]);
}

beforeAll(() => {
  // The seed is idempotent, so planting it here is safe whatever ran before.
  const result = runSeedScript('index.ts');
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
}, 120_000);

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('the human-code sequences are advanced past the seed (AC 2 — NFR-OPS-006, DM-03)', () => {
  it('given a seeded database, when the real nextHumanCode(tx, "PIECE") is called, then the code is past the 32 fixture pieceCodes — never LO-P-0001 again', async () => {
    const code = await mintUnderLock('PIECE');
    expect(code).toMatch(/^LO-P-[0-9]{4,}$/);
    // 33 on a pristine reset+seed; monotonically larger once the suite has burned codes.
    expect(codeNumber(code)).toBeGreaterThanOrEqual(33);
    expect(code).not.toBe('LO-P-0001');
  });

  it('given a seeded database, when the real nextHumanCode(tx, "COA") is called, then the code is past the 32 fixture coaNumbers', async () => {
    const code = await mintUnderLock('COA');
    expect(code).toMatch(/^LO-COA-[0-9]{4,}$/);
    expect(codeNumber(code)).toBeGreaterThanOrEqual(33);
    expect(code).not.toBe('LO-COA-0001');
  });

  it('given a seeded database, when the real nextHumanCode(tx, "EDITION") is called, then the code is past the fixture editionCode LO-E-0001', async () => {
    const code = await mintUnderLock('EDITION');
    expect(code).toMatch(/^LO-E-[0-9]{4,}$/);
    expect(codeNumber(code)).toBeGreaterThanOrEqual(2);
    expect(code).not.toBe('LO-E-0001');
  });

  it('given a seeded database, when order_number_seq is read (never minted from here — the 5b/5c trap), then the next ORDER code can no longer be LO-10001', async () => {
    // READ-ONLY on purpose: see the header. last_value/is_called burn nothing; the next
    // nextval is last_value + 1 when is_called, else last_value itself — so "past the
    // seeded LO-10001" means (10001, called) or anything beyond. Burns only increase,
    // so this holds whatever the parallel suite has minted.
    const result = await dbUnpooled.execute(
      sql`SELECT last_value AS "lastValue", is_called AS "isCalled" FROM "order_number_seq"`,
    );
    const row = result.rows[0] as { lastValue: string | number | bigint; isCalled: boolean };
    const lastValue = BigInt(row.lastValue);
    expect(lastValue).toBeGreaterThanOrEqual(10001n);
    if (lastValue === 10001n) {
      expect(row.isCalled).toBe(true); // 10001 already spent on the fixture — next is 10002
    }
  });
});
