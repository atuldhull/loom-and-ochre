import { dbUnpooled, pools } from '@repo/db';
import { nextHumanCode } from '@repo/db/human-codes';
import { setting } from '@repo/db/schema';
import { advanceHumanCodeSequences } from '@repo/db/seed/human-codes';
import { HumanCodePrefixMissingError, newId } from '@repo/core';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { makeProductFixture } from './helpers/product-fixture';
import { runSeedScript, SEED_SEQUENCE_LOCK_KEY } from './seed/run-seed-script';

/**
 * Phase 5a §6 — nextHumanCode against the REAL database (DM-03, D3, NN-07). No mocks.
 *
 * The prefix-mutation tests run inside transactions that ALWAYS roll back, so the GLOBAL
 * 'humanCodePrefix' row other parallel test files read (settings-seed.test.ts) is never
 * visibly changed. A rolled-back transaction burns sequence numbers — accepted (DM-03).
 */

class RollbackSentinel extends Error {}

/** Runs work in a transaction and unconditionally rolls it back. */
async function inRolledBackTransaction(
  work: (tx: Parameters<Parameters<typeof dbUnpooled.transaction>[0]>[0]) => Promise<void>,
): Promise<void> {
  try {
    await dbUnpooled.transaction(async (tx) => {
      await work(tx);
      throw new RollbackSentinel('roll the test transaction back');
    });
  } catch (error) {
    if (!(error instanceof RollbackSentinel)) throw error;
  }
}

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('sequential allocation is gapless and duplicate-free (AC 4 — DM-03)', () => {
  // 1,000 allocations = 2,000 sequential wsproxy round-trips on one open connection. Cheap
  // alone, but the project's 30s ceiling is not enough under full-suite parallel load — the
  // same per-test override the 4b Category-tree test needed.
  it(
    'given order_number_seq restarted at 10001, when 1,000 codes are allocated sequentially, then they are exactly LO-10001…LO-11000 in order',
    { timeout: 240_000 },
    async () => {
      // Restart makes this test deterministic on every run — without it the second run
      // starts wherever the first left the sequence (phase 5a §6).
      await dbUnpooled.execute(sql`ALTER SEQUENCE order_number_seq RESTART WITH 10001`);
      const codes: string[] = [];
      await dbUnpooled.transaction(async (tx) => {
        for (let i = 0; i < 1000; i++) {
          codes.push(await nextHumanCode(tx, 'ORDER'));
        }
      });
      const expected = Array.from({ length: 1000 }, (_, i) => `LO-${String(10001 + i)}`);
      expect(codes).toEqual(expected); // in order ⇒ no gaps; toEqual ⇒ no duplicates
    },
  );
});

describe('concurrent allocation never collides (AC 4 — DM-03)', () => {
  it(
    'given 50 real parallel transactions, when each allocates a PIECE code, then 50 distinct codes and zero errors',
    { timeout: 120_000 },
    async () => {
      const codes = await Promise.all(
        Array.from({ length: 50 }, () =>
          dbUnpooled.transaction((tx) => nextHumanCode(tx, 'PIECE')),
        ),
      );
      expect(codes).toHaveLength(50);
      expect(new Set(codes).size).toBe(50);
      for (const code of codes) {
        expect(code).toMatch(/^LO-P-\d{4,}$/);
      }
    },
  );
});

describe('every kind produces its canon shape from the live Setting prefix', () => {
  it('given the five kinds, when allocated, then each is prefixed, padded, and never a UUID', async () => {
    await dbUnpooled.transaction(async (tx) => {
      const shapes: [Parameters<typeof nextHumanCode>[1], RegExp][] = [
        ['ORDER', /^LO-\d+$/],
        ['PIECE', /^LO-P-\d{4,}$/],
        ['COMMISSION', /^LO-C-\d{4,}$/],
        ['COA', /^LO-COA-\d{4,}$/],
        ['EDITION', /^LO-E-\d{4,}$/],
      ];
      for (const [kind, shape] of shapes) {
        const code = await nextHumanCode(tx, kind);
        expect(code).toMatch(shape);
        expect(code).toMatch(/^[A-Z]{1,8}-/);
        expect(code).not.toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
      }
    });
  });
});

describe('Order.orderNumber accepts a minted code (phase 5c AC 11 — DM-03)', () => {
  // This test lives HERE, not in schema-identity.test.ts, on purpose: it burns
  // order_number_seq, and the 1,000-code test above asserts ABSOLUTE numbers after a
  // RESTART — a burn from a parallel test file corrupts it (the 5b trap). Tests within one
  // file run sequentially, so there is no race.
  it('given nextHumanCode(tx, "ORDER"), when an Order is inserted with it, then the insert is accepted, the value matches /^[A-Z]{1,8}-/ and matches no UUID', async () => {
    let orderNumber = '';
    await inRolledBackTransaction(async (tx) => {
      orderNumber = await nextHumanCode(tx, 'ORDER');
      const orderId = newId();
      await tx.execute(sql`
        INSERT INTO "Order" (
          "id", "orderNumber", "email", "status", "paymentStatus", "fulfillmentStatus",
          "currency", "subtotalMinor", "shippingMinor", "taxMinor", "discountMinor",
          "totalMinor", "taxBreakdownJson", "billingAddressSnapshotJson",
          "shippingAddressSnapshotJson", "isGift", "channel"
        ) VALUES (
          ${orderId}, ${orderNumber}, ${'julian@example.test'}, 'PLACED', 'PAID',
          'UNFULFILLED', 'INR', 840000, 0, 0, 0, 840000, '{}'::jsonb, '{}'::jsonb,
          '{}'::jsonb, false, 'WEB'
        )`);
    });
    expect(orderNumber).toMatch(/^[A-Z]{1,8}-/);
    expect(orderNumber).not.toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
  });
});

describe('CommissionRequest.commissionRef and COA.coaNumber accept minted codes (phase 5d AC 7 — DM-03)', () => {
  // Like the Order test above, these live HERE: the file is sequential, so burning
  // commission_ref_seq / coa_number_seq cannot race the shape assertions above.
  it('given nextHumanCode(tx, "COMMISSION"), when a CommissionRequest is inserted with it, then the insert is accepted, the value matches /^[A-Z]{1,8}-/ and matches no UUID', async () => {
    let commissionRef = '';
    await inRolledBackTransaction(async (tx) => {
      commissionRef = await nextHumanCode(tx, 'COMMISSION');
      await tx.execute(sql`
        INSERT INTO "CommissionRequest" (
          "id", "commissionRef", "email", "status", "revisionsIncluded",
          "revisionsRemaining", "isFinalSale"
        ) VALUES (
          ${newId()}, ${commissionRef}, ${'priya@example.test'}, 'SUBMITTED', 2, 2, true
        )`);
    });
    expect(commissionRef).toMatch(/^LO-C-\d{4,}$/);
    expect(commissionRef).toMatch(/^[A-Z]{1,8}-/);
    expect(commissionRef).not.toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
  });

  it('given nextHumanCode(tx, "COA"), when a COA is inserted with it against a real Piece, then the insert is accepted, the value matches /^[A-Z]{1,8}-/ and matches no UUID', async () => {
    // The fixture commits its own graph (COA.pieceId is NOT NULL and FK'd); the COA row
    // itself rolls back, leaving no residue.
    const fixture = await makeProductFixture();
    let coaNumber = '';
    try {
      await inRolledBackTransaction(async (tx) => {
        coaNumber = await nextHumanCode(tx, 'COA');
        await tx.execute(sql`
          INSERT INTO "COA" ("id", "pieceId", "coaNumber")
          VALUES (${newId()}, ${fixture.ids.pieceId}, ${coaNumber})`);
      });
    } finally {
      await fixture.cleanup();
    }
    expect(coaNumber).toMatch(/^LO-COA-\d{4,}$/);
    expect(coaNumber).toMatch(/^[A-Z]{1,8}-/);
    expect(coaNumber).not.toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
  });
});

describe('the seed advances the sequences EXACTLY one past the fixtures (phase 06b AC 2, phase 06d AC 2)', () => {
  // These live HERE, not in tests/db/seed/seed-human-codes.test.ts, on purpose: proving the
  // exact landing point means REWINDING piece/coa/edition sequences first, and every other
  // burner of those sequences is in this file — file-sequential, so no race (the 5b/5c
  // order_number_seq trap, generalised). The one out-of-file reader (the >= property test
  // in tests/db/seed/) mints under the same advisory lock, so it can never observe the
  // rewind window. setval/nextval are non-transactional; the rollback discards nothing that
  // matters (gaps are fine, DM-03).
  beforeAll(() => {
    // The exact expectations need the 32 Pieces / 32 COAs / 1 Edition committed.
    const result = runSeedScript('index.ts');
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  }, 120_000);

  // The ORDER case is phase 06d's (AC 2), extended by 34b: the seed plants LO-10001 (06d) AND
  // nine dashboard-fixture orders LO-10002…LO-10010 (34b §2.5), so the advance must land
  // order_number_seq where the REAL first runtime mint is LO-10011 — if it minted a code the
  // seed already used, Aarti's next order would die on UNIQUE (orderNumber). It lives in
  // THIS file (not tests/db/seed/seed-human-codes.test.ts, where the phase file asked)
  // because the 1,000-code test above RESTARTs order_number_seq and asserts absolutes
  // without the advisory lock — any out-of-file ORDER mint can corrupt it (the 5b/5c
  // trap); in-file, everything is sequential.
  const cases: [Parameters<typeof nextHumanCode>[1], string, string][] = [
    ['ORDER', 'order_number_seq', 'LO-10011'],
    ['PIECE', 'piece_code_seq', 'LO-P-0033'],
    ['COA', 'coa_number_seq', 'LO-COA-0033'],
    ['EDITION', 'edition_code_seq', 'LO-E-0002'],
  ];

  for (const [kind, sequenceName, expected] of cases) {
    it(`given ${sequenceName} rewound to 1, when the seed's advance re-runs and the REAL nextHumanCode(tx, "${kind}") mints, then it returns exactly ${expected}`, async () => {
      let code = '';
      await inRolledBackTransaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(${SEED_SEQUENCE_LOCK_KEY})`);
        await tx.execute(sql`SELECT setval(${sequenceName}::regclass, 1, false)`);
        await advanceHumanCodeSequences(tx); // what the seed runs LAST — derives 32/32/1 from the rows
        code = await nextHumanCode(tx, kind);
      });
      expect(code).toBe(expected);
    });
  }
});

describe('the prefix is data, not a constant (AC 5 — D3 / NN-07)', () => {
  it('given the Setting row changed to "XX", when the next code is generated in that transaction, then it is XX-… with no code change, no redeploy, no restart', async () => {
    await inRolledBackTransaction(async (tx) => {
      await tx
        .update(setting)
        .set({ valueJson: 'XX' })
        .where(and(eq(setting.key, 'humanCodePrefix'), eq(setting.scope, 'GLOBAL')));
      const code = await nextHumanCode(tx, 'EDITION');
      expect(code).toMatch(/^XX-E-\d{4,}$/);
    });
  });

  it('given the Setting row soft-deleted, when generating, then HUMAN_CODE_PREFIX_MISSING — it does NOT fall back to "LO"', async () => {
    await inRolledBackTransaction(async (tx) => {
      await tx
        .update(setting)
        .set({ deletedAt: new Date() })
        .where(and(eq(setting.key, 'humanCodePrefix'), eq(setting.scope, 'GLOBAL')));
      await expect(nextHumanCode(tx, 'ORDER')).rejects.toThrow(HumanCodePrefixMissingError);
    });
  });

  it('given the Setting row hard-deleted (owner-only; the app role cannot), when generating, then HUMAN_CODE_PREFIX_MISSING', async () => {
    await inRolledBackTransaction(async (tx) => {
      await tx
        .delete(setting)
        .where(and(eq(setting.key, 'humanCodePrefix'), eq(setting.scope, 'GLOBAL')));
      try {
        await nextHumanCode(tx, 'COA');
        expect.unreachable('nextHumanCode without a prefix row must throw');
      } catch (error) {
        expect((error as HumanCodePrefixMissingError).code).toBe('HUMAN_CODE_PREFIX_MISSING');
      }
    });
  });

  it('given the Setting row set to a non-string JSON value, when generating, then HUMAN_CODE_PREFIX_MISSING', async () => {
    await inRolledBackTransaction(async (tx) => {
      await tx
        .update(setting)
        .set({ valueJson: 42 })
        .where(and(eq(setting.key, 'humanCodePrefix'), eq(setting.scope, 'GLOBAL')));
      await expect(nextHumanCode(tx, 'PIECE')).rejects.toThrow(HumanCodePrefixMissingError);
    });
  });
});
