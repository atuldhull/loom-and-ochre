/**
 * core/console/today — the pure ordering and the labels of the "Needs you now" queue
 * (phase 34b §2.1; PRD §5.2.3, ADM-022, AC-03.5/AC-03.6).
 *
 * Framework-free, pure, and the SINGLE definition of row ordering and row copy. No React, no
 * Next, no Drizzle type, no `any` (this module is `@repo/core/console`, deliberately absent from
 * the core barrel so it can never be pulled into the public storefront bundle). The dashboard
 * repository (`db/repositories/console-dashboard.ts`) produces the counts; THIS file decides the
 * order they render in and the exact words each one shows.
 */

/** The eight rows of §5.2.3, in the exact order the PRD prints them (order 1..8). */
export type TodayRowKey =
  | 'PAYMENTS_FAILED'
  | 'TO_PACK'
  | 'LATE'
  | 'COMMISSIONS'
  | 'MESSAGES'
  | 'REVIEWS'
  | 'ON_HOLD'
  | 'RETURNS';

/** One row of the "Needs you now" queue, as the repository hands it up. */
export type TodayRow = {
  /** §5.2.3 order 1..8 — the key is the identity; the order is `TODAY_ROW_ORDER` below. */
  readonly key: TodayRowKey;
  readonly count: number;
  /** "2 orders to pack" — words plus a numeral (ADM-022), from `labelFor`. */
  readonly label: string;
  /** The pre-filtered saved view that produced the count (`/orders?view=to-pack`, …). */
  readonly href: string;
  /** PAYMENTS_FAILED only: an unresolved chargeback forces this row first, always (AC-03.5). */
  readonly hasChargeback: boolean;
};

/**
 * The §5.2.3 order, 1..8. Defined once so the sort and the labels can never fall out of step.
 * A row's position in this array IS its rank when no chargeback is in play.
 */
export const TODAY_ROW_ORDER: readonly TodayRowKey[] = [
  'PAYMENTS_FAILED',
  'TO_PACK',
  'LATE',
  'COMMISSIONS',
  'MESSAGES',
  'REVIEWS',
  'ON_HOLD',
  'RETURNS',
];

/**
 * The eight labels, singular (n = 1) and plural (n ≥ 2), EXACT (§5.2.3, AC-03.6). The singular
 * is not the plural with the `s` stripped — "1 order is late" vs "{n} orders are late" — so the
 * two forms are written out, not derived. `{n}` in the plural is replaced with the numeral.
 */
const ROW_LABELS: Readonly<Record<TodayRowKey, { readonly one: string; readonly many: string }>> = {
  PAYMENTS_FAILED: { one: '1 payment failed or disputed', many: '{n} payments failed or disputed' },
  TO_PACK: { one: '1 order to pack', many: '{n} orders to pack' },
  LATE: { one: '1 order is late', many: '{n} orders are late' },
  COMMISSIONS: { one: '1 commission waiting on you', many: '{n} commissions waiting on you' },
  MESSAGES: { one: '1 message unanswered', many: '{n} messages unanswered' },
  REVIEWS: { one: '1 review to approve', many: '{n} reviews to approve' },
  ON_HOLD: { one: '1 order on hold', many: '{n} orders on hold' },
  RETURNS: { one: '1 return to action', many: '{n} returns to action' },
};

/**
 * The exact copy for one row at a given count. `n = 1` is the singular; every other n uses the
 * plural template with `{n}` filled in. `n = 0` never renders (the row is hidden by
 * `orderNeedsYouNow`), but the plural form is returned honestly if asked ("0 orders to pack").
 */
export function labelFor(key: TodayRowKey, n: number): string {
  const label = ROW_LABELS[key];
  if (n === 1) return label.one;
  return label.many.replace('{n}', String(n));
}

/**
 * Hide every zero row, then order the rest (ADM-023 renders the single "Nothing needs you" line
 * when this returns `[]`). A row carrying an unresolved chargeback sorts FIRST, always, whatever
 * the other counts (AC-03.5); otherwise the §5.2.3 order 1..8 holds. Pure — no mutation of the
 * input array.
 */
export function orderNeedsYouNow(rows: readonly TodayRow[]): readonly TodayRow[] {
  const rank = (key: TodayRowKey): number => TODAY_ROW_ORDER.indexOf(key);
  return rows
    .filter((row) => row.count > 0)
    .slice()
    .sort((a, b) => {
      // A chargeback is the one thing that jumps the queue — before the §5.2.3 order is even
      // consulted (AC-03.5). Two chargeback rows (there is only ever one, PAYMENTS_FAILED) or
      // two ordinary rows fall through to the canonical order.
      if (a.hasChargeback !== b.hasChargeback) return a.hasChargeback ? -1 : 1;
      return rank(a.key) - rank(b.key);
    });
}

// ── 34c: the pure presentation helpers (§2.3/§2.4/§2.5/§2.6) ──────────────────────────────────
// Framework-free and off the public bundle (this is `@repo/core/console`, absent from the core
// barrel). The SCREEN is React in `apps/console`; everything here is a plain value or a string so
// it is unit-testable with no DOM — the destination a row links to, the studio's days label, the
// undo affordance the ledger row earns, and the sparkline's geometry.

/**
 * The pre-filtered saved view each "Needs you now" row links to (§2.3). 34a's placeholder ECHOES
 * the `?view=` param (`/orders?view=to-pack` → "Orders · view: to-pack"), so the link is testable
 * today; phase 37 builds the real list. Written once here so the row and its destination cannot
 * drift.
 */
export const TODAY_VIEW_HREF: Readonly<Record<TodayRowKey, string>> = {
  PAYMENTS_FAILED: '/orders?view=payments',
  TO_PACK: '/orders?view=to-pack',
  LATE: '/orders?view=late',
  COMMISSIONS: '/commissions?view=waiting',
  MESSAGES: '/enquiries?view=unanswered',
  REVIEWS: '/reviews?view=pending',
  ON_HOLD: '/orders?view=on-hold',
  RETURNS: '/returns?view=to-action',
};

/**
 * The studio entry's days-remaining line (§2.5). **Overdue is carried by the WORD, never by colour
 * alone** (A11Y): a negative `daysRemaining` reads "overdue by N days". `null` (a commission with
 * no promised date) reads "no ship date yet".
 */
export function studioDaysLabel(daysRemaining: number | null): string {
  if (daysRemaining === null) return 'no ship date yet';
  if (daysRemaining < 0) {
    const overdueBy = -daysRemaining;
    return overdueBy === 1 ? 'overdue by 1 day' : `overdue by ${String(overdueBy)} days`;
  }
  if (daysRemaining === 0) return 'due today';
  return daysRemaining === 1 ? '1 day left' : `${String(daysRemaining)} days left`;
}

/** Which undo control a `Recent activity` row earns — the ADM-003 boundary decided as a value. */
export type UndoAffordance = 'undo' | 'audit-link' | 'none';

/**
 * **`Undo` inherits the guard of what it undoes (ADM-003)** — §2.6, the one rule this screen must
 * not get wrong. `undefined` (an unregistered action) earns NO undo affordance at all; a `guarded`
 * action (a price change, a deletion, a refund) earns only the LINK to `/audit`, because its undo
 * demands a fresh passkey assertion and a typed reason — phase 40's `/audit` screen, never a second
 * step-up prompt here (the parallel write path D4/SM-01 forbid). An unguarded action earns the
 * inline `Undo`, which calls the EXISTING `audit.undo` and lets the server re-check everything.
 */
export function undoAffordanceFor(
  registered: { readonly guarded: boolean } | undefined,
): UndoAffordance {
  if (registered === undefined) return 'none';
  return registered.guarded ? 'audit-link' : 'undo';
}

/** One plotted point of the sparkline, in SVG user units (top-left origin). */
export type SparklinePoint2D = { readonly x: number; readonly y: number };

/** The hand-drawn sparkline's geometry (§2.4) — no chart library, ever (PERF-ADM-04). */
export type SparklineGeometry = {
  readonly width: number;
  readonly height: number;
  readonly points: readonly SparklinePoint2D[];
  /** `"x,y x,y …"` for a single `<polyline>`. */
  readonly polyline: string;
};

/**
 * Turn 14 days of `bigint` minor units into pixel coordinates (§2.4, DM-01). **Money stays a
 * `bigint` right up to the pixel**: the ratio is computed with integer arithmetic and only the
 * final CO-ORDINATE — a layout number, never a figure shown to anyone — becomes a `Number`. The
 * exact rupee amounts live in the `<table>` equivalent, rendered with `formatMoney`. A day whose
 * refunds exceeded its captures clamps to the baseline (documented) rather than drawing below it.
 */
export function sparklineGeometry(
  series: readonly { readonly capturedMinor: bigint }[],
  width = 280,
  height = 48,
): SparklineGeometry {
  const count = series.length;
  if (count === 0) {
    return { width, height, points: [], polyline: '' };
  }

  let max = 0n;
  for (const point of series) {
    const value = point.capturedMinor > 0n ? point.capturedMinor : 0n;
    if (value > max) max = value;
  }

  const step = count === 1 ? 0 : width / (count - 1);
  const scaledHeight = BigInt(Math.round(height));

  const points = series.map((point, index): SparklinePoint2D => {
    const value = point.capturedMinor > 0n ? point.capturedMinor : 0n;
    // The ratio, as an integer over `height` — no float touches the money value.
    const scaled = max === 0n ? 0n : (value * scaledHeight) / max;
    const y = height - Number(scaled);
    const x = count === 1 ? width / 2 : Math.round(index * step * 100) / 100;
    return { x, y };
  });

  const polyline = points.map((p) => `${String(p.x)},${String(p.y)}`).join(' ');
  return { width, height, points, polyline };
}
