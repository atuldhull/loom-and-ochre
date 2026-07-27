import { resolveAvailability } from './availability';
import type { ProductCardView } from './types';

/**
 * core/catalog/product-block-projection — the one domain shape a Journal Post's live product
 * block, its shop-the-story rail and its crawlable JSON-LD link block all read (phase 14c §2B).
 *
 * ONE projection feeds all three surfaces (SD-B: never a second read, never a second rule), so
 * the inline block, the rail card and the ItemList link can never disagree about what is live,
 * what is sold, or what a piece costs. The `LIVE` variant carries the PLP's own `ProductCardView`
 * — the exact hydration `db/repositories/catalog-listing.ts#toCard` produces — so the price string
 * is byte-identical to every other card (incl. the multi-variant en-dash range), the badge copy
 * comes from the one `core/catalog/badge.ts` table, and NO `bigint`/`Money` ever crosses into a UI
 * component (constraint 1: `ProductCardView` carries formatted strings only, phase 7A). `soldOn` is
 * added beside the card so the sold sub-line can be derived here, from the ONE availability rule.
 *
 * DM-10 / DM-12: every commercial value on `LIVE` is a Postgres read. A Product that is deleted,
 * unpublished, off a live Category, or has no `VariantPrice` row in the display currency
 * (`CURRENCY_UNPRICED` — no FX at display time, ever) is `UNAVAILABLE`, never a `LIVE` with a
 * guessed or converted price (phase 14c §2B / constraint 1). A malformed `productId` is
 * `UNAVAILABLE` too — never a throw (constraint 3).
 */
export type ProductBlockProjection =
  | {
      readonly kind: 'LIVE';
      readonly productId: string;
      /** The PLP card hydration, verbatim — price string, badge, images, isSold (`toCard`). */
      readonly card: ProductCardView;
      /** `Product.soldAt` — the sale date behind "found a home in {Month Year}"; null when unsold. */
      readonly soldOn: Date | null;
    }
  | { readonly kind: 'UNAVAILABLE'; readonly productId: string };

/** Narrow to the renderable half — the rail and the JSON-LD both keep only these. */
export function isLiveProductBlock(
  projection: ProductBlockProjection,
): projection is Extract<ProductBlockProjection, { kind: 'LIVE' }> {
  return projection.kind === 'LIVE';
}

/**
 * The sold block's honest sub-line — canon §5.2's "This one found a home in {Month Year}.",
 * derived from the ONE availability rule (`resolveAvailability`), never a second copy of the
 * sentence and never a second month formatter. `soldOn === null` (a Product withdrawn without a
 * recorded sale) yields null — the block says nothing rather than inventing a month (the same
 * choice the PDP sold state makes). `today` is injected (no clock in `core/`); the month is read
 * on the Asia/Kolkata civil calendar, exactly as the PDP reads it.
 */
export function productBlockSoldLine(soldOn: Date | null, today: Date): string | null {
  if (soldOn === null) return null;
  return resolveAvailability({
    availabilityType: 'SOLD_ARCHIVED',
    quantity: 0,
    reservedQuantity: 0,
    batchSize: null,
    edition: null,
    capacity: null,
    releaseDate: null,
    soldAt: soldOn,
    today,
  }).subLine;
}
