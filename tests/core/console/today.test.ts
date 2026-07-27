import { describe, expect, it } from 'vitest';

import { labelFor, orderNeedsYouNow, type TodayRow, type TodayRowKey } from '@repo/core/console';

/**
 * core/console/today — the PURE ordering and labels (phase 34b §6; §5.2.3, AC-03.5/AC-03.6).
 * No DB, no network — just the sort and the copy.
 */

function row(key: TodayRowKey, count: number, hasChargeback = false): TodayRow {
  return { key, count, label: labelFor(key, count), href: `/x?view=${key}`, hasChargeback };
}

describe('orderNeedsYouNow — hides zero rows, chargeback first, else §5.2.3 order (AC-03.5)', () => {
  it('given every queue empty, then it returns [] (34c renders the single "Nothing needs you" line)', () => {
    const rows: TodayRow[] = [row('TO_PACK', 0), row('LATE', 0), row('REVIEWS', 0)];
    expect(orderNeedsYouNow(rows)).toEqual([]);
  });

  it('hides the zero rows and keeps only the non-zero ones', () => {
    const rows = [row('TO_PACK', 2), row('LATE', 0), row('REVIEWS', 1)];
    expect(orderNeedsYouNow(rows).map((r) => r.key)).toEqual(['TO_PACK', 'REVIEWS']);
  });

  it('given no chargeback, then the §5.2.3 order 1..8 holds regardless of input order', () => {
    const rows = [
      row('RETURNS', 1),
      row('TO_PACK', 3),
      row('PAYMENTS_FAILED', 1),
      row('ON_HOLD', 1),
      row('LATE', 2),
      row('COMMISSIONS', 1),
      row('MESSAGES', 4),
      row('REVIEWS', 1),
    ];
    expect(orderNeedsYouNow(rows).map((r) => r.key)).toEqual([
      'PAYMENTS_FAILED',
      'TO_PACK',
      'LATE',
      'COMMISSIONS',
      'MESSAGES',
      'REVIEWS',
      'ON_HOLD',
      'RETURNS',
    ]);
  });

  it('given an unresolved chargeback, then that row sorts FIRST, always — even placed last in the input', () => {
    const rows = [
      row('TO_PACK', 9),
      row('LATE', 9),
      row('PAYMENTS_FAILED', 1, true), // the chargeback row, deliberately smallest count
    ];
    expect(orderNeedsYouNow(rows)[0]?.key).toBe('PAYMENTS_FAILED');
  });

  it('does not mutate its input', () => {
    const rows = [row('LATE', 1), row('TO_PACK', 1)];
    const before = rows.map((r) => r.key);
    orderNeedsYouNow(rows);
    expect(rows.map((r) => r.key)).toEqual(before);
  });
});

describe('labelFor — exact at n = 1 and n = 2 for all eight keys (§2.1, AC-03.6)', () => {
  const cases: ReadonlyArray<readonly [TodayRowKey, string, string]> = [
    ['PAYMENTS_FAILED', '1 payment failed or disputed', '2 payments failed or disputed'],
    ['TO_PACK', '1 order to pack', '2 orders to pack'],
    ['LATE', '1 order is late', '2 orders are late'],
    ['COMMISSIONS', '1 commission waiting on you', '2 commissions waiting on you'],
    ['MESSAGES', '1 message unanswered', '2 messages unanswered'],
    ['REVIEWS', '1 review to approve', '2 reviews to approve'],
    ['ON_HOLD', '1 order on hold', '2 orders on hold'],
    ['RETURNS', '1 return to action', '2 returns to action'],
  ];

  for (const [key, one, two] of cases) {
    it(`${key}: n=1 is "${one}" and n=2 is "${two}"`, () => {
      expect(labelFor(key, 1)).toBe(one);
      expect(labelFor(key, 2)).toBe(two);
    });
  }

  it('the singular is never the plural with the numeral (AC-03.6): "1 order to pack", not "1 orders"', () => {
    expect(labelFor('TO_PACK', 1)).toBe('1 order to pack');
    expect(labelFor('TO_PACK', 1)).not.toBe('1 orders to pack');
  });
});
