import { formatMoney, type Money } from '@repo/core';

import { cn } from '../cn';

/**
 * Price — FR-DS-064.
 *
 * `type.price` (Fraunces 500, tabular numerals), symbol and digits as one non-breaking unit
 * (FR-DS-015): at 320px the `₹` must never orphan onto the previous line.
 *
 * There is **no compare-at / was-price / strikethrough-discount rendering anywhere** (FR-DS-065).
 * The one struck-through price in the entire system is the sold price on a `SOLD_ARCHIVED` PDP,
 * and it is struck because the object is gone, not because it is cheap.
 *
 * A range renders `₹8,400 – ₹12,000`. **Never "From ₹8,400"** — that under-promises and then
 * surprises, which is bait-and-switch with better manners.
 */

/**
 * FR-DS-064: "Zero / negative — **Impossible.** There is no rendering for it."
 *
 * The guard lives HERE, in the UI, and in the price-specific domain code when it lands — not in
 * the `Money` type. A `Money` of `0n` (a zero tax line) and a negative `Money` (a discount line)
 * are both legitimate values; a **price** of zero or below is not (canon §6, rule 11 / NN-12).
 */
export class PriceNotRenderableError extends Error {
  public readonly code = 'PRICE_NOT_RENDERABLE' as const;

  public constructor(minor: bigint) {
    super(
      `A price of ${minor.toString()} minor units cannot be rendered. ` +
        'A price of zero or below is refused at the database, in the domain and in the UI (NN-12).',
    );
    this.name = 'PriceNotRenderableError';
  }
}

function assertRenderable(value: Money): void {
  if (value.minor <= 0n) throw new PriceNotRenderableError(value.minor);
}

export type PriceProps = {
  value: Money;
  /** `SOLD_ARCHIVED` only (FR-DS-064). Hiding the price of a sold piece reads as evasive. */
  struck?: boolean;
  /** A Product whose variants differ in price. Rendered `low – high`, with an en dash. */
  range?: readonly [Money, Money];
};

export function Price({ value, struck = false, range }: PriceProps) {
  assertRenderable(value);

  if (range) {
    const [low, high] = range;
    assertRenderable(low);
    assertRenderable(high);

    return (
      <span className={cn('ui-price', struck && 'ui-price--struck')}>
        <span className="ui-price__amount">{formatMoney(low)}</span>
        {/* An en dash, spaced. Not a hyphen, not "to", not "From". */}
        {' – '}
        <span className="ui-price__amount">{formatMoney(high)}</span>
      </span>
    );
  }

  return (
    <span className={cn('ui-price', struck && 'ui-price--struck')}>
      <span className="ui-price__amount">{formatMoney(value)}</span>
    </span>
  );
}
