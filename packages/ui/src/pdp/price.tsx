import type { Money } from '@repo/core';
import { formatMoney } from '@repo/core';

import { Price } from '../primitives/price';

/**
 * The PDP price block (phase 9b §2.2; PRD §7.4). `Money` (bigint minor units) in,
 * presentment string out through `core/money`'s `formatMoney` — INR lakh grouping
 * (`₹1,20,000`), tabular numerals via `type.price`. Rounding happened once, in core; no
 * float, no bare number, no `toFixed` exists on this path (constraint 1).
 *
 * The box is height-reserved (`.ui-buybox__price` in styles.css) so a later range → exact
 * swap (9c's variant selection) shifts nothing (CLS = 0, FR-PDP-013).
 *
 * Compare-at (§7.4.2): struck, `ink.muted`, **after** the live price, with the honest
 * one-line reason — no percentage, no savings flash, never `status.danger` (FR-PDP-005).
 * The reason's data source is the Console's compare-at flow (phases 33/35); the prop exists
 * so the rendering is pinned now. A compare-at at or below the live price is not a
 * compare-at and is not rendered (the 07b `toCard` rule).
 *
 * The tax line is [BLOCKED: OQ-02] — no tax line renders at all, deliberately (canon §12:
 * never invent an answer to an Open Question).
 */
export function PdpPrice({
  price,
  compareAt = null,
  compareAtReason = null,
  range = null,
  struck = false,
}: {
  readonly price: Money;
  readonly compareAt?: Money | null;
  readonly compareAtReason?: string | null;
  /** The not-yet-selected multi-variant case: `₹3,200 – ₹4,800` (9c drives it). */
  readonly range?: { readonly min: Money; readonly max: Money } | null;
  /** SOLD_ARCHIVED only: struck through but visible (canon §5.2). */
  readonly struck?: boolean;
}) {
  const showCompareAt = compareAt !== null && compareAt.minor > price.minor && !struck;
  return (
    <div className="ui-buybox__price" data-testid="pdp-price">
      <p className="ui-buybox__price-row">
        {range !== null ? (
          <Price value={range.min} range={[range.min, range.max]} />
        ) : (
          <Price value={price} struck={struck} />
        )}
        {showCompareAt && (
          /* §7.4.2: struck, muted, AFTER the live price — the entire visual treatment. */
          <s className="ui-buybox__compare-at">{formatMoney(compareAt)}</s>
        )}
      </p>
      {showCompareAt && compareAtReason !== null && (
        <p className="ui-buybox__compare-at-reason">{compareAtReason}</p>
      )}
      {/* No tax line — [BLOCKED: OQ-02]. */}
    </div>
  );
}
