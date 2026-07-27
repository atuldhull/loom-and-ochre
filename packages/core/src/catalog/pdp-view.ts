import type { Money } from '../money';
import type { DeliveryPromise } from '../shipping/delivery-promise';
import type { AvailabilityType, AvailabilityView, DimensionsMm, IsoDateString } from './types';

/**
 * core/catalog/pdp-view — the ONE server read's domain shape (phase 9a §2.3, §7-local
 * FR-PDP-007 / AC-PDP-02). The badge, the sub-line, the CTA, the lead-time line and the
 * JSON-LD `availability` are all fields of THIS object, resolved from one request — five
 * surfaces that can never disagree. Money is `Money` (DM-01); no Drizzle row, no bigint
 * column leaks past the repository.
 *
 * Lives in its own module (not `types.ts`) so the type may import `core/shipping` without
 * creating a module cycle: shipping's input types import `catalog/types`.
 */

/** One purchasable option, hydrated for 9c's selector: price, stock, piece — per variant. */
export type PdpVariantView = {
  readonly id: string;
  readonly variantSlug: string;
  readonly sku: string;
  readonly title: string;
  readonly position: number;
  readonly isDefault: boolean;
  /** §7.7.2's closed axes as stored (`{size, frame, ...}`); 9c renders the controls. */
  readonly optionValuesJson: unknown;
  readonly weightGrams: number;
  readonly dimensionsMmJson: DimensionsMm;
  /** The INR `VariantPrice` row as `Money` (this phase is INR-only; phase 26 adds the rest). */
  readonly price: Money;
  readonly compareAtPrice: Money | null;
  readonly quantity: number;
  readonly reservedQuantity: number;
  /** quantity − reservedQuantity, clamped at 0 (DM-07). MADE_TO_ORDER variants read 0 here. */
  readonly available: number;
  readonly trackInventory: boolean;
  /** The variant's live Piece code (`LO-P-0012`), when one exists (ONE_OF_A_KIND). */
  readonly pieceCode: string | null;
  readonly isSelected: boolean;
};

/** The §5.1 editioned strip's numbers — read from the Edition entity, never scalars (DM-13). */
export type PdpEditionView = {
  readonly editionCode: string;
  readonly editionSize: number;
  readonly editionNumber: number;
  /** Live member Products not SOLD_ARCHIVED — `getEditionAvailability`'s reading (canon #42). */
  readonly availableCount: number;
};

export type PdpView = {
  readonly product: {
    readonly id: string;
    readonly slug: string;
    readonly title: string;
    readonly subtitle: string | null;
    readonly availabilityType: AvailabilityType;
    readonly leadTimeDays: number;
    readonly leadTimeWhy: string | null;
    readonly capacitySlotsPerMonth: number | null;
    readonly releaseDate: IsoDateString | null;
    readonly soldAt: Date | null;
    readonly batchSize: number | null;
  };
  /** All live variants in `position` order — 9c's selector payload. */
  readonly variants: readonly PdpVariantView[];
  /**
   * §7-local FR-PDP-014: the passed `variantSlug` wins → else the cheapest available →
   * else nothing selected (`null` — e.g. a SOLD_ARCHIVED Product; the projection then reads
   * the default variant's stock row).
   */
  readonly selectedVariant: PdpVariantView | null;
  readonly edition: PdpEditionView | null;
  /** The selected (or default) variant's piece code — the PDP's provenance line. */
  readonly pieceCode: string | null;
  /** The canon §5.1 row, resolved (§2.1). */
  readonly availability: AvailabilityView;
  /** The NN-05 date promise, resolved (§2.2). */
  readonly deliveryPromise: DeliveryPromise;
  /**
   * `Setting.returnWindowDays` (GLOBAL), read in the SAME single round trip (phase 10a
   * §2.5/§2.6 — FR-PDP-006: every returns day-count interpolates from the Setting, never a
   * hard-coded 14; extending the one view model beats a second query per module).
   */
  readonly returnWindowDays: number;
};
