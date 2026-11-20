import { sql } from 'drizzle-orm';

import type { Tx } from '../../human-codes';
import { edition, product, productVariant, variantPrice } from '../../schema/catalogue';
import type { AvailabilityType, ProductStatus, TagType } from '../../schema/enums';
import { inventoryItem } from '../../schema/inventory';
import { seedToday } from '../clock';
import { seedHumanCode, seedPrefix } from '../human-codes';
import { seedId } from '../ids';
import { seedCategoryId } from './categories';

/**
 * The 43 fixture Products — phase 06b, AMENDMENT-02 §5 (paintings-first), plus phase 9a
 * §2.4's one three-variant LIMITED_STOCK print run. Every fixture is a painting on one of
 * the ten leaf Categories, spread across the three traditions. The mix is the amendment's
 * gallery mix, deliberately superseding PRD §20.8.4's 12/6/8/4/6 row (phase 06b §1,
 * adjudicated): 27 ONE_OF_A_KIND (26 PUBLISHED + the 1 DRAFT) / 6 LIMITED_STOCK / 5
 * MADE_TO_ORDER / 0 PRE_ORDER / 5 SOLD_ARCHIVED = 43 (42 + 1 DRAFT).
 *
 * Money is bigint minor units, never a float (DM-01): `840000n` is ₹8,400.00. Prices are
 * placeholder-realistic and owner-editable in the Console (AMENDMENT-02 §5 — the owner has
 * not fixed pricing). Every variant carries its INR VariantPrice row in the same transaction
 * (D1 — `trg_variant_has_inr_price` refuses anything else at COMMIT), and every INR row's
 * `costFloorMinor` is > 0 and strictly below `priceMinor` so no fixture trips phase 33's
 * price guard on day one.
 *
 * Named fixtures later phases test against — do not rename these slugs casually:
 *   - NN-02 badge boundary (phase 07 AC 5): the five LIMITED_STOCK giclée runs at
 *     quantities 1 / 4 / 5 / 6 / 9 of an original 12.
 *   - Edition LO-E-0001 (DM-13): editionSize 12, members No. 1 / 3 / 7 / 12 — No. 3 is the
 *     SOLD_ARCHIVED member, so the PDP strip can render "3 of 12 still available" honestly.
 *   - `a-lotus-pichwai-to-order` has capacitySlotsPerMonth = 1 (phase 36's full-month case).
 *   - `a-kohbar-painted-to-order` carries TWO variants at two INR prices (phase 07's
 *     en-dash price range card); its price-band derives from the DEFAULT variant.
 *   - `sparrow-pair-on-handmade-paper` is the blank-subtitle PUBLISHED fixture.
 *   - `srinathji-at-sharad-purnima` is the ₹1,20,000 (12000000n) lakh-grouping fixture and
 *     the only `above-60000` band member.
 *   - `kohbar-study-in-red-ochre` is the single DRAFT — the publish-refusal fixture that
 *     will fail the gate on exactly one count (no HERO Media, which 06c never gives it).
 *   - `churning-of-the-ocean-print-run` (phase 9a §2.4) is THE three-variant fixture:
 *     size × frame axes, one out-of-stock variant, one non-existent combination, and a
 *     deliberately null batchSize — 9c's selector and AC 3's no-denominator case.
 *
 * Toy dormancy (AMENDMENT-02 §4, TSG): the child-safety facts live on the 1:1
 * ProductToySafety table (phase 35a), and NO Product gets a row — no toy, wool or decor
 * fixture exists anywhere in the paintings-first seed. OQ-15 stays open, dormant.
 */

export type SeedCurrency = 'INR' | 'USD' | 'GBP' | 'EUR';

export type SeedPrice = {
  readonly currency: SeedCurrency;
  /** DM-01: bigint minor units. 840000n is ₹8,400.00. */
  readonly priceMinor: bigint;
  /** Set on the INR rows only (phase 06b §2.2); always > 0 and < priceMinor. */
  readonly costFloorMinor: bigint | null;
};

export type SeedDimensionsMm = { readonly w: number; readonly h: number; readonly d: number };

export type SeedVariant = {
  readonly variantSlug: string;
  readonly sku: string;
  readonly title: string;
  readonly optionValuesJson: Record<string, string> | null;
  readonly weightGrams: number;
  readonly dimensionsMm: SeedDimensionsMm;
  readonly position: number;
  readonly isDefault: boolean;
  readonly prices: readonly SeedPrice[];
  /** quantity 1 for ONE_OF_A_KIND, the pinned NN-02 count for LIMITED_STOCK, 0 otherwise. */
  readonly inventoryQuantity: number;
  /**
   * Phase 7B §2.2: set (2) on exactly ONE fixture — `gond-birds-giclee-run`, the
   * quantity-6/reserved-2 badge fixture whose `available` must compute to 4 of 12.
   * Real reservations (Reservation rows) are phase 20's; this is stock data only.
   */
  readonly inventoryReservedQuantity?: number | undefined;
  /** false only for MADE_TO_ORDER (capacity-gated, canon §5.1). */
  readonly trackInventory: boolean;
};

export type SeedPieceSpec = {
  /** The honest flaw — one real sentence per Piece (NN-10). Never empty. */
  readonly uniqueNotes: string;
  readonly dimensionsMm: SeedDimensionsMm;
};

/**
 * Hand-set tags only. price-band and availability-type are DERIVED in derive-tags.ts and
 * deliberately not representable here (canon §4.2 — derived, never hand-set).
 */
export type SeedHandTags = {
  readonly material: readonly string[]; // >= 1
  readonly technique: readonly string[]; // >= 1
  readonly colourFamily: readonly string[]; // 1..3
  readonly sizeClass: string; // exactly 1
  readonly room: readonly string[]; // 0..n
  readonly occasion: readonly string[]; // 0..n
  readonly care: readonly string[]; // 0..n
};

export type SeedProduct = {
  readonly slug: string;
  readonly title: string;
  readonly subtitle: string | null;
  /** Inner HTML of one honest paragraph — wrapped in <p> at insert. */
  readonly description: string;
  readonly story: string;
  readonly availabilityType: AvailabilityType;
  readonly categorySlug: string;
  readonly status: ProductStatus;
  readonly leadTimeDays: number;
  readonly capacitySlotsPerMonth: number | null;
  /**
   * Phase 9a §2.2 / AC-PDP-07: the one-line *why* under a long lead time, in her voice.
   * Set on every MADE_TO_ORDER fixture with leadTimeDays > 5 (all five); absent elsewhere.
   * Placeholder-realistic, owner-editable — never generated at render time.
   */
  readonly leadTimeWhy?: string;
  readonly editionNumber: number | null;
  readonly hoursToMake: string | null; // numeric(5,1) — hours, never money (NN-10)
  readonly publishedDaysAgo: number | null; // null only for the DRAFT
  readonly soldDaysAgo: number | null; // set only on SOLD_ARCHIVED
  readonly siblingOfSlug: string | null; // close-cousin links only — never an edition (DM-13)
  readonly hsCode: string; // 9701 family — hand-paintings (AMENDMENT-02 §5)
  readonly materialsDeclaration: string;
  readonly isHandmadeDeclaration: boolean;
  readonly netWeightGrams: number;
  readonly customsValueUsdMinor: bigint;
  /**
   * Phase 7B §2.1/§2.2: the ORIGINAL batch count behind the LIMITED_STOCK "N of 12" badge
   * (NN-02 — quantity decrements, this does not). Set 12 on the five giclée runs, absent
   * everywhere else.
   */
  readonly batchSize?: number;
  /**
   * Phase 7B §2.2 / §6.6.3: scoped pinning — set (1) on exactly one leaf fixture
   * (`sita-in-the-grove`) so the scoped-pinning integration test has something to bite on.
   */
  readonly pinnedPosition?: number;
  readonly piece: SeedPieceSpec | null;
  readonly tags: SeedHandTags;
  readonly variants: readonly SeedVariant[];
  /**
   * Phase 10a §2.7: the §12.1.1 structured provenance document, stored verbatim as
   * `Product.provenanceItemsJson`. Set on THREE fixtures (the fully-populated flagship,
   * the no-placeholder small work with `surfaceMedium`/`materialLotId` absent, and the
   * MTO kohbar whose "what makes it itself" is `variance`, not a Piece); every other row
   * stays null — partial documents render partially, never with a placeholder.
   */
  readonly provenance?: SeedProvenance;
};

/** Mirrors core/catalog/provenance.ts's parsed shape — all slots optional. */
export type SeedProvenance = {
  readonly inspiration?: string;
  readonly materials?: readonly {
    readonly materialTagSlug?: string;
    readonly detail: string;
    readonly sourceName?: string;
    readonly materialLotId?: string;
  }[];
  readonly technique?: readonly { readonly techniqueTagSlug?: string; readonly detail: string }[];
  readonly variance?: string;
  readonly surfaceMedium?: string;
  readonly careRitual?: string;
};

/** The one Edition — a numbered archival giclée run of the signature Tree of Life (DM-13). */
export const TREE_OF_LIFE_EDITION = {
  key: 'tree-of-life-giclee',
  title: 'The Tree of Life at First Light, Archival Giclée Run',
  editionSize: 12,
} as const;

export const seedEditionId = (): string => seedId('edition', TREE_OF_LIFE_EDITION.key);
export const seedProductId = (slug: string): string => seedId('product', slug);
export const seedVariantId = (productSlug: string, variantSlug: string): string =>
  seedId('product-variant', `${productSlug}:${variantSlug}`);
export const seedVariantPriceId = (
  productSlug: string,
  variantSlug: string,
  currency: SeedCurrency,
): string => seedId('variant-price', `${productSlug}:${variantSlug}:${currency}`);
export const seedInventoryItemId = (productSlug: string, variantSlug: string): string =>
  seedId('inventory-item', `${productSlug}:${variantSlug}`);

const MS_PER_DAY = 86_400_000;

/** A single-variant helper — 41 of the 43 Products have exactly one variant. */
function oneVariant(spec: {
  variantSlug: string;
  sku: string;
  title: string;
  weightGrams: number;
  dimensionsMm: SeedDimensionsMm;
  prices: readonly SeedPrice[];
  inventoryQuantity: number;
  inventoryReservedQuantity?: number;
  trackInventory?: boolean;
}): readonly SeedVariant[] {
  return [
    {
      variantSlug: spec.variantSlug,
      sku: spec.sku,
      title: spec.title,
      optionValuesJson: null,
      weightGrams: spec.weightGrams,
      dimensionsMm: spec.dimensionsMm,
      position: 0,
      isDefault: true,
      prices: spec.prices,
      inventoryQuantity: spec.inventoryQuantity,
      inventoryReservedQuantity: spec.inventoryReservedQuantity,
      trackInventory: spec.trackInventory ?? true,
    },
  ];
}

const inr = (priceMinor: bigint, costFloorMinor: bigint): SeedPrice => ({
  currency: 'INR',
  priceMinor,
  costFloorMinor,
});
const fx = (currency: Exclude<SeedCurrency, 'INR'>, priceMinor: bigint): SeedPrice => ({
  currency,
  priceMinor,
  costFloorMinor: null, // the cost floor is per-currency; only INR is set in the seed (§2.2)
});

/**
 * The 43 fixtures, in the order the leaves print in AMENDMENT-02 §2. Array order is
 * load-bearing for pieces.ts: `pieceCode`/`coaNumber` are positional over the Products that
 * carry a Piece, in THIS order (NFR-OPS-006 — the same fixture gets the same code forever;
 * the 9a print-run fixture is piece-less, so inserting it moved no code).
 */
export const SEED_PRODUCTS: readonly SeedProduct[] = [
  // ── madhubani-mithila › mithila-tree-of-life ──────────────────────────────────────────
  {
    slug: 'the-tree-of-life-at-first-light',
    title: 'The Tree of Life at First Light',
    subtitle: 'The signature Madhubani tree, painted over three weeks',
    description:
      'A Madhubani tree of life on handmade paper, 56 by 76 cm, painted in natural mineral and plant pigments inside a double floral border.',
    story:
      'I began this tree at five in the morning and kept that first hour in the ochre. The kachni line work alone took nine days; the numbered giclée run of twelve is printed from this original.',
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: 'mithila-tree-of-life',
    status: 'PUBLISHED',
    leadTimeDays: 3,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '90',
    publishedDaysAgo: 55,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Natural mineral and plant pigments on handmade paper',
    isHandmadeDeclaration: true,
    netWeightGrams: 180,
    customsValueUsdMinor: 50000n,
    piece: {
      uniqueNotes:
        'A faint ochre run below the lowest branch, where the pigment pooled on a humid afternoon. I left it; it reads as rain.',
      dimensionsMm: { w: 560, h: 760, d: 2 },
    },
    // Phase 10a §2.7: the fully-populated provenance fixture (surfaceMedium, sourceName
    // and materialLotId all present; careRitual carries the §7.14 prose paragraph).
    provenance: {
      inspiration:
        'I painted this the week the first monsoon cloud crossed the terrace, and kept that first hour of ochre light in the double border.',
      materials: [
        {
          materialTagSlug: 'natural-pigment',
          detail: 'Mineral and plant pigments I grind myself, dye lot 26-A.',
          sourceName: 'a pigment seller in Madhubani bazaar',
          materialLotId: '26-A',
        },
        {
          materialTagSlug: 'handmade-paper',
          detail: 'Unbleached handmade paper, 300 gsm, cut from full sheets.',
          sourceName: 'a family paper workshop in Sanganer',
        },
      ],
      technique: [
        { techniqueTagSlug: 'kachni-line-work', detail: 'nine days of kachni nib line' },
        { techniqueTagSlug: 'bharni-colour-fill', detail: 'bharni fill laid flat in two sittings' },
      ],
      surfaceMedium: 'Natural pigment on handmade paper',
      careRitual:
        'Hang it where the morning light reaches it sideways, not straight on. Once a season, take it down and look at the back; paper tells you early when a wall is turning damp.',
    },
    tags: {
      material: ['natural-pigment', 'handmade-paper'],
      technique: ['hand-painted', 'kachni-line-work', 'bharni-colour-fill'],
      colourFamily: ['ochre', 'vermilion', 'indigo'],
      sizeClass: 'medium',
      room: ['living-room'],
      occasion: ['housewarming'],
      care: ['keep-out-of-direct-sun', 'frame-under-glass'],
    },
    variants: oneVariant({
      variantSlug: 'unframed',
      sku: 'MM-TOL-001',
      title: 'Unframed sheet',
      weightGrams: 180,
      dimensionsMm: { w: 560, h: 760, d: 2 },
      prices: [inr(4200000n, 2200000n), fx('USD', 52500n), fx('GBP', 39900n), fx('EUR', 46500n)],
      inventoryQuantity: 1,
    }),
  },
  {
    slug: 'tree-of-life-giclee-no-1',
    title: 'Tree of Life Giclée, No. 1',
    subtitle: 'From the numbered archival run of twelve',
    description:
      'An archival giclée print of The Tree of Life at First Light on cotton rag paper, 42 by 56 cm, hand-numbered and signed in pencil.',
    story:
      'Twelve prints, never more. I proof each sheet against the original before I sign it; this is the first of the run.',
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: 'mithila-tree-of-life',
    status: 'PUBLISHED',
    leadTimeDays: 2,
    capacitySlotsPerMonth: null,
    editionNumber: 1,
    hoursToMake: null,
    publishedDaysAgo: 40,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97019099',
    materialsDeclaration: 'Pigment inks on archival cotton rag paper',
    isHandmadeDeclaration: false,
    netWeightGrams: 120,
    customsValueUsdMinor: 11500n,
    piece: {
      uniqueNotes:
        'The deckled left edge wobbles by a few millimetres; the paper was torn by hand, not cut.',
      dimensionsMm: { w: 420, h: 560, d: 1 },
    },
    tags: {
      material: ['archival-print-paper'],
      technique: ['giclee-print'],
      colourFamily: ['ochre', 'vermilion', 'indigo'],
      sizeClass: 'medium',
      room: ['study'],
      occasion: ['housewarming'],
      care: ['keep-out-of-direct-sun', 'frame-under-glass'],
    },
    variants: oneVariant({
      variantSlug: 'print',
      sku: 'MM-TOL-E01',
      title: 'Numbered print',
      weightGrams: 120,
      dimensionsMm: { w: 420, h: 560, d: 1 },
      prices: [inr(950000n, 300000n), fx('USD', 12500n), fx('GBP', 9900n), fx('EUR', 11500n)],
      inventoryQuantity: 1,
    }),
  },
  {
    slug: 'tree-of-life-giclee-no-7',
    title: 'Tree of Life Giclée, No. 7',
    subtitle: 'From the numbered archival run of twelve',
    description:
      'An archival giclée print of The Tree of Life at First Light on cotton rag paper, 42 by 56 cm, hand-numbered and signed in pencil.',
    story:
      'The seventh sheet of twelve. Each one is proofed against the original in north light before it earns its number.',
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: 'mithila-tree-of-life',
    status: 'PUBLISHED',
    leadTimeDays: 2,
    capacitySlotsPerMonth: null,
    editionNumber: 7,
    hoursToMake: null,
    publishedDaysAgo: 40,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97019099',
    materialsDeclaration: 'Pigment inks on archival cotton rag paper',
    isHandmadeDeclaration: false,
    netWeightGrams: 120,
    customsValueUsdMinor: 11500n,
    piece: {
      uniqueNotes:
        'A whisper of ink haze in the lower margin from the seventh pass, visible only at a raking angle.',
      dimensionsMm: { w: 420, h: 560, d: 1 },
    },
    tags: {
      material: ['archival-print-paper'],
      technique: ['giclee-print'],
      colourFamily: ['ochre', 'vermilion', 'indigo'],
      sizeClass: 'medium',
      room: ['study'],
      occasion: ['housewarming'],
      care: ['keep-out-of-direct-sun', 'frame-under-glass'],
    },
    variants: oneVariant({
      variantSlug: 'print',
      sku: 'MM-TOL-E07',
      title: 'Numbered print',
      weightGrams: 120,
      dimensionsMm: { w: 420, h: 560, d: 1 },
      prices: [inr(950000n, 300000n), fx('USD', 12500n), fx('GBP', 9900n), fx('EUR', 11500n)],
      inventoryQuantity: 1,
    }),
  },
  {
    slug: 'tree-of-life-giclee-no-12',
    title: 'Tree of Life Giclée, No. 12',
    subtitle: 'The last print of the numbered run of twelve',
    description:
      'An archival giclée print of The Tree of Life at First Light on cotton rag paper, 42 by 56 cm, hand-numbered and signed in pencil.',
    story:
      'The last of the run. When this one is signed the edition is closed, and the plate file is retired with it.',
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: 'mithila-tree-of-life',
    status: 'PUBLISHED',
    leadTimeDays: 2,
    capacitySlotsPerMonth: null,
    editionNumber: 12,
    hoursToMake: null,
    publishedDaysAgo: 40,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97019099',
    materialsDeclaration: 'Pigment inks on archival cotton rag paper',
    isHandmadeDeclaration: false,
    netWeightGrams: 120,
    customsValueUsdMinor: 11500n,
    piece: {
      uniqueNotes:
        'The pencil numbering pressed slightly deeper here; I signed it the day the edition closed.',
      dimensionsMm: { w: 420, h: 560, d: 1 },
    },
    tags: {
      material: ['archival-print-paper'],
      technique: ['giclee-print'],
      colourFamily: ['ochre', 'vermilion', 'indigo'],
      sizeClass: 'medium',
      room: ['study'],
      occasion: ['housewarming'],
      care: ['keep-out-of-direct-sun', 'frame-under-glass'],
    },
    variants: oneVariant({
      variantSlug: 'print',
      sku: 'MM-TOL-E12',
      title: 'Numbered print',
      weightGrams: 120,
      dimensionsMm: { w: 420, h: 560, d: 1 },
      prices: [inr(950000n, 300000n), fx('USD', 12500n), fx('GBP', 9900n), fx('EUR', 11500n)],
      inventoryQuantity: 1,
    }),
  },
  {
    // NN-02 badge boundary: 4 of 12 remaining → "Small batch · 4 of 12 remaining".
    slug: 'tree-of-life-giclee-print-run',
    title: 'Tree of Life, Small Giclée Print',
    subtitle: 'An unnumbered print run of twelve, 30 by 40 cm',
    description:
      'A smaller giclée print of the signature tree on archival cotton rag, 30 by 40 cm, from an unnumbered run of twelve.',
    story:
      'Not everyone has a wall for the full sheet. This print keeps the tree at a size a study desk can carry.',
    availabilityType: 'LIMITED_STOCK',
    categorySlug: 'mithila-tree-of-life',
    status: 'PUBLISHED',
    leadTimeDays: 2,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: null,
    publishedDaysAgo: 35,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97019099',
    materialsDeclaration: 'Pigment inks on archival cotton rag paper',
    isHandmadeDeclaration: false,
    netWeightGrams: 90,
    customsValueUsdMinor: 5900n,
    batchSize: 12, // phase 7B §2.1 — available 4 of 12: "Small batch (U+00B7) 4 of 12 remaining"
    piece: null,
    tags: {
      material: ['archival-print-paper'],
      technique: ['giclee-print'],
      colourFamily: ['ochre', 'multicolour'],
      sizeClass: 'small',
      room: ['study', 'hallway'],
      occasion: ['just-because'],
      care: ['keep-out-of-direct-sun', 'frame-under-glass'],
    },
    variants: oneVariant({
      variantSlug: 'print',
      sku: 'MM-TOL-P30',
      title: 'Unnumbered print',
      weightGrams: 90,
      dimensionsMm: { w: 300, h: 400, d: 1 },
      prices: [inr(480000n, 160000n)],
      inventoryQuantity: 4,
    }),
  },
  {
    // Edition member No. 3 — the SOLD one, so the strip can say "3 of 12 still available".
    slug: 'tree-of-life-giclee-no-3',
    title: 'Tree of Life Giclée, No. 3',
    subtitle: 'From the numbered archival run of twelve',
    description:
      'An archival giclée print of The Tree of Life at First Light on cotton rag paper, 42 by 56 cm, hand-numbered and signed in pencil.',
    story:
      'The third sheet of twelve. It found its home early in the run; the archive keeps its photographs and its certificate on record.',
    availabilityType: 'SOLD_ARCHIVED',
    categorySlug: 'mithila-tree-of-life',
    status: 'PUBLISHED',
    leadTimeDays: 2,
    capacitySlotsPerMonth: null,
    editionNumber: 3,
    hoursToMake: null,
    publishedDaysAgo: 40,
    soldDaysAgo: 25,
    siblingOfSlug: null,
    hsCode: '97019099',
    materialsDeclaration: 'Pigment inks on archival cotton rag paper',
    isHandmadeDeclaration: false,
    netWeightGrams: 120,
    customsValueUsdMinor: 11500n,
    piece: {
      uniqueNotes:
        'A grain of paper dust settled in the ink during printing, fixed under the varnish near the trunk.',
      dimensionsMm: { w: 420, h: 560, d: 1 },
    },
    tags: {
      material: ['archival-print-paper'],
      technique: ['giclee-print'],
      colourFamily: ['ochre', 'vermilion', 'indigo'],
      sizeClass: 'medium',
      room: ['study'],
      occasion: ['housewarming'],
      care: ['keep-out-of-direct-sun', 'frame-under-glass'],
    },
    variants: oneVariant({
      variantSlug: 'print',
      sku: 'MM-TOL-E03',
      title: 'Numbered print',
      weightGrams: 120,
      dimensionsMm: { w: 420, h: 560, d: 1 },
      prices: [inr(950000n, 300000n)],
      inventoryQuantity: 0,
    }),
  },

  // ── madhubani-mithila › mithila-kohbar-ritual ─────────────────────────────────────────
  {
    // THE single DRAFT (phase 06b §2.5) — the publish-refusal fixture: 06c gives it no Media.
    slug: 'kohbar-study-in-red-ochre',
    title: 'Kohbar Study in Red Ochre',
    subtitle: 'A working study for the wedding chamber wall',
    description:
      'A Kohbar study on handmade paper, 30 by 40 cm, worked in red ochre and vermilion: the lotus pond and the bamboo grove in their oldest arrangement.',
    story:
      'A Kohbar is painted for a wedding night, and every family wall is different. This study is how I think before the real one.',
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: 'mithila-kohbar-ritual',
    status: 'DRAFT',
    leadTimeDays: 2,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '10',
    publishedDaysAgo: null,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Natural mineral pigments on handmade paper',
    isHandmadeDeclaration: true,
    netWeightGrams: 90,
    customsValueUsdMinor: 3500n,
    piece: {
      uniqueNotes:
        'The red ochre field is burnished unevenly near the centre; the study was worked fast, wet over dry.',
      dimensionsMm: { w: 300, h: 400, d: 2 },
    },
    tags: {
      material: ['natural-pigment', 'handmade-paper'],
      technique: ['hand-painted', 'kachni-line-work'],
      colourFamily: ['vermilion', 'terracotta'],
      sizeClass: 'small',
      room: ['bedroom'],
      occasion: ['wedding'],
      care: ['keep-out-of-direct-sun', 'frame-under-glass'],
    },
    variants: oneVariant({
      variantSlug: 'unframed',
      sku: 'MM-KBR-STD',
      title: 'Unframed sheet',
      weightGrams: 90,
      dimensionsMm: { w: 300, h: 400, d: 2 },
      prices: [inr(240000n, 90000n)],
      inventoryQuantity: 1,
    }),
  },
  {
    slug: 'kohbar-for-a-wedding-morning',
    title: 'Kohbar for a Wedding Morning',
    subtitle: 'The full wedding-chamber composition on a 56 by 76 sheet',
    description:
      'A complete Kohbar on handmade paper, 56 by 76 cm: lotus pond, bamboo grove, parrots and the sun and moon, in natural pigments.',
    story:
      'This is the composition my grandmother painted straight onto the wall. Seventy-five hours, most of them in the fine kachni lines around the pond.',
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: 'mithila-kohbar-ritual',
    status: 'PUBLISHED',
    leadTimeDays: 3,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '75',
    publishedDaysAgo: 50,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Natural mineral and plant pigments on handmade paper',
    isHandmadeDeclaration: true,
    netWeightGrams: 180,
    customsValueUsdMinor: 42500n,
    piece: {
      uniqueNotes:
        'Two pinholes in the top corners where the sheet was pegged while the bharni fill dried.',
      dimensionsMm: { w: 560, h: 760, d: 2 },
    },
    tags: {
      material: ['natural-pigment', 'handmade-paper'],
      technique: ['hand-painted', 'kachni-line-work', 'bharni-colour-fill'],
      colourFamily: ['vermilion', 'ochre', 'indigo'],
      sizeClass: 'medium',
      room: ['bedroom', 'living-room'],
      occasion: ['wedding'],
      care: ['keep-out-of-direct-sun', 'frame-under-glass'],
    },
    variants: oneVariant({
      variantSlug: 'unframed',
      sku: 'MM-KBR-001',
      title: 'Unframed sheet',
      weightGrams: 180,
      dimensionsMm: { w: 560, h: 760, d: 2 },
      prices: [inr(3600000n, 1600000n), fx('USD', 43500n), fx('GBP', 33500n), fx('EUR', 39900n)],
      inventoryQuantity: 1,
    }),
  },
  {
    slug: 'kohbar-with-parrots-and-lotus',
    title: 'Kohbar with Parrots and Lotus',
    subtitle: 'Parrots, turtles and the lotus pond, in poster colour',
    description:
      'A Kohbar on handmade paper, 56 by 76 cm, painted in poster colour: the parrot pair above the pond, turtles below, the border closed with fish.',
    story:
      'Poster colour is the Kohbar of my own generation, bought at the Madhubani bazaar the way my mother bought pigment stones. It dries flat and honest.',
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: 'mithila-kohbar-ritual',
    status: 'PUBLISHED',
    leadTimeDays: 2,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '40',
    publishedDaysAgo: 22,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Poster colour on handmade paper',
    isHandmadeDeclaration: true,
    netWeightGrams: 180,
    customsValueUsdMinor: 21500n,
    piece: {
      uniqueNotes:
        'One parrot tail took the green a shade darker than its pair; the brush was overloaded and I let it stand.',
      dimensionsMm: { w: 560, h: 760, d: 2 },
    },
    tags: {
      material: ['poster-colour', 'handmade-paper'],
      technique: ['hand-painted', 'bharni-colour-fill'],
      colourFamily: ['forest-green', 'vermilion'],
      sizeClass: 'medium',
      room: ['bedroom'],
      occasion: ['wedding', 'housewarming'],
      care: ['keep-out-of-direct-sun', 'frame-under-glass'],
    },
    variants: oneVariant({
      variantSlug: 'unframed',
      sku: 'MM-KBR-002',
      title: 'Unframed sheet',
      weightGrams: 180,
      dimensionsMm: { w: 560, h: 760, d: 2 },
      prices: [inr(1800000n, 700000n)],
      inventoryQuantity: 1,
    }),
  },
  {
    // The two-variant fixture: phase 07 renders an en-dash price RANGE from these two INR
    // prices; the price-band tag still derives from the DEFAULT (30x40) variant.
    slug: 'a-kohbar-painted-to-order',
    title: 'A Kohbar, Painted to Order',
    subtitle: 'The wedding wall, remade for your own morning',
    description:
      'A Kohbar composition painted to order on handmade paper, in two sheet sizes. The same arrangement every time, and never twice the same.',
    story:
      'I paint these after you ask, not before. Allow three weeks; the kachni lines cannot be hurried and the pond must dry flat.',
    availabilityType: 'MADE_TO_ORDER',
    categorySlug: 'mithila-kohbar-ritual',
    status: 'PUBLISHED',
    leadTimeDays: 21,
    capacitySlotsPerMonth: 3,
    leadTimeWhy:
      'Each kohbar is drawn fresh in nib and brush, and the reds rest two days before I roll it.',
    editionNumber: null,
    hoursToMake: '18',
    publishedDaysAgo: 48,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Natural mineral pigments on handmade paper',
    isHandmadeDeclaration: true,
    netWeightGrams: 90,
    customsValueUsdMinor: 4500n,
    piece: null,
    // Phase 10a §2.7: the MADE_TO_ORDER provenance fixture — no Piece, so "what makes it
    // itself" comes from `variance` (§12.1.1's batch/MTO source).
    provenance: {
      inspiration:
        'The kohbar is the wall my grandmother painted for every wedding; I remake it so a new house can begin under one.',
      materials: [
        {
          materialTagSlug: 'natural-pigment',
          detail: 'vermilion and ochre ground fresh per sheet',
        },
      ],
      technique: [
        { techniqueTagSlug: 'kachni-line-work', detail: 'kachni line work drawn fresh every time' },
      ],
      variance:
        'Yours will follow this arrangement, and it will not be this photograph; the lotus pond settles differently on every sheet.',
      careRitual:
        'Let it live behind glass, and let the red mellow a shade in its first year. Kohbars are meant to age with the house.',
    },
    tags: {
      material: ['natural-pigment', 'handmade-paper'],
      technique: ['hand-painted', 'kachni-line-work', 'bharni-colour-fill'],
      colourFamily: ['vermilion', 'ochre'],
      sizeClass: 'small',
      room: ['bedroom'],
      occasion: ['wedding'],
      care: ['keep-out-of-direct-sun', 'frame-under-glass'],
    },
    variants: [
      {
        variantSlug: '30x40-cm',
        sku: 'MM-KBR-030',
        title: '30 by 40 cm sheet',
        optionValuesJson: { size: '30 x 40 cm' },
        weightGrams: 90,
        dimensionsMm: { w: 300, h: 400, d: 2 },
        position: 0,
        isDefault: true,
        prices: [inr(320000n, 140000n)],
        inventoryQuantity: 0,
        trackInventory: false,
      },
      {
        variantSlug: '56x76-cm',
        sku: 'MM-KBR-056',
        title: '56 by 76 cm sheet',
        optionValuesJson: { size: '56 x 76 cm' },
        weightGrams: 180,
        dimensionsMm: { w: 560, h: 760, d: 2 },
        position: 1,
        isDefault: false,
        prices: [inr(480000n, 200000n)],
        inventoryQuantity: 0,
        trackInventory: false,
      },
    ],
  },

  // ── madhubani-mithila › mithila-figures-folklore ──────────────────────────────────────
  {
    slug: 'fish-bride-procession',
    title: "The Fish Bride's Procession",
    subtitle: 'Figures in profile, carrying the bride to the river',
    description:
      'A Madhubani narrative sheet, 56 by 76 cm: the fish bride carried to the river in procession, every figure in profile, in natural pigments.',
    story:
      'The fish is Mithila shorthand for good fortune. I gave the bride a fish for a palanquin and let the drummers set the border rhythm.',
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: 'mithila-figures-folklore',
    status: 'PUBLISHED',
    leadTimeDays: 3,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '60',
    publishedDaysAgo: 45,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Natural mineral and plant pigments on handmade paper',
    isHandmadeDeclaration: true,
    netWeightGrams: 180,
    customsValueUsdMinor: 33500n,
    piece: {
      uniqueNotes:
        'A repaired tear, about a centimetre, in the lower border; the paper snagged on the drying line and I mended it from the back.',
      dimensionsMm: { w: 560, h: 760, d: 2 },
    },
    tags: {
      material: ['natural-pigment', 'handmade-paper'],
      technique: ['hand-painted', 'kachni-line-work', 'bharni-colour-fill'],
      colourFamily: ['indigo', 'vermilion', 'mustard'],
      sizeClass: 'medium',
      room: ['living-room', 'hallway'],
      occasion: ['wedding'],
      care: ['keep-out-of-direct-sun', 'frame-under-glass'],
    },
    variants: oneVariant({
      variantSlug: 'unframed',
      sku: 'MM-FIG-001',
      title: 'Unframed sheet',
      weightGrams: 180,
      dimensionsMm: { w: 560, h: 760, d: 2 },
      prices: [inr(2800000n, 1200000n)],
      inventoryQuantity: 1,
    }),
  },
  {
    slug: 'sita-in-the-grove',
    title: 'Sita in the Grove',
    subtitle: 'Sita waits in the ashoka grove, ringed in godna dots',
    description:
      'A Madhubani figure painting on handmade paper, 56 by 76 cm: Sita seated in the ashoka grove, the canopy built from godna dot rings.',
    story:
      'The godna style comes from tattoo patterns older than any paper. I tightened the dot rhythm as the evening cooled and the grove closed around her.',
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: 'mithila-figures-folklore',
    status: 'PUBLISHED',
    leadTimeDays: 3,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '55',
    publishedDaysAgo: 30,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Natural mineral pigments and ink on handmade paper',
    isHandmadeDeclaration: true,
    netWeightGrams: 180,
    customsValueUsdMinor: 26500n,
    // Phase 7B §2.2: the ONE pinned fixture. Deliberately a middling-score Product (in no
    // featured Collection, no full shot recipe): it leads its own leaf and L1 PLPs under
    // `featured` ONLY because it is pinned, and drops back under any other sort or on /shop
    // (§6.6.3) — which is exactly what the scoped-pinning test bites on.
    pinnedPosition: 1,
    piece: {
      uniqueNotes:
        'The godna dot ring is denser on the right of the canopy; I tightened the rhythm as the evening cooled.',
      dimensionsMm: { w: 560, h: 760, d: 2 },
    },
    tags: {
      material: ['natural-pigment', 'ink', 'handmade-paper'],
      technique: ['hand-painted', 'godna-dot-work', 'kachni-line-work'],
      colourFamily: ['ochre', 'forest-green'],
      sizeClass: 'medium',
      room: ['bedroom', 'study'],
      occasion: ['anniversary'],
      care: ['keep-out-of-direct-sun', 'frame-under-glass'],
    },
    variants: oneVariant({
      variantSlug: 'unframed',
      sku: 'MM-FIG-002',
      title: 'Unframed sheet',
      weightGrams: 180,
      dimensionsMm: { w: 560, h: 760, d: 2 },
      prices: [inr(2200000n, 900000n), fx('USD', 26500n), fx('GBP', 19900n), fx('EUR', 24500n)],
      inventoryQuantity: 1,
    }),
  },
  {
    slug: 'the-village-women-at-the-pond',
    title: 'The Village Women at the Pond',
    subtitle: 'Mithila figures on stretched canvas, 60 by 90',
    description:
      'A Mithila figure painting in acrylic on stretched canvas, 60 by 90 cm: five women at the pond at dusk, water pots in profile.',
    story:
      'Canvas lets the figures stand taller than paper allows. I kept the pond black and let the saris carry all the colour.',
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: 'mithila-figures-folklore',
    status: 'PUBLISHED',
    leadTimeDays: 3,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '80',
    publishedDaysAgo: 18,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Acrylic paint on cotton canvas',
    isHandmadeDeclaration: true,
    netWeightGrams: 1200,
    customsValueUsdMinor: 46500n,
    piece: {
      uniqueNotes:
        'A knot in the canvas weave sits under the third woman and shows as a small ridge in a raking light.',
      dimensionsMm: { w: 600, h: 900, d: 20 },
    },
    tags: {
      material: ['acrylic-paint', 'canvas'],
      technique: ['hand-painted', 'kachni-line-work'],
      colourFamily: ['charcoal', 'vermilion', 'mustard'],
      sizeClass: 'large',
      room: ['living-room', 'office-reception'],
      occasion: ['housewarming'],
      care: ['dust-gently', 'avoid-damp-walls'],
    },
    variants: oneVariant({
      variantSlug: 'stretched-canvas',
      sku: 'MM-FIG-003',
      title: 'Stretched canvas',
      weightGrams: 1200,
      dimensionsMm: { w: 600, h: 900, d: 20 },
      prices: [inr(3900000n, 1700000n)],
      inventoryQuantity: 1,
    }),
  },
  {
    slug: 'raja-salhesh-in-procession',
    title: 'Raja Salhesh in Procession',
    subtitle: 'The folk king rides out, in vermilion and lampblack',
    description:
      'A Madhubani narrative sheet, 56 by 76 cm: Raja Salhesh rides out under a fringed umbrella, the procession drawn in lampblack ink.',
    story:
      'Salhesh is the hero the Dusadh community painted long before galleries asked. This sheet found its home quickly; the archive keeps its record.',
    availabilityType: 'SOLD_ARCHIVED',
    categorySlug: 'mithila-figures-folklore',
    status: 'PUBLISHED',
    leadTimeDays: 3,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '50',
    publishedDaysAgo: 160,
    soldDaysAgo: 120,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Natural mineral pigments and ink on handmade paper',
    isHandmadeDeclaration: true,
    netWeightGrams: 180,
    customsValueUsdMinor: 30900n,
    piece: {
      uniqueNotes:
        'The lampblack was ground a little coarse and the umbrella fringe carries its grain.',
      dimensionsMm: { w: 560, h: 760, d: 2 },
    },
    tags: {
      material: ['natural-pigment', 'ink', 'handmade-paper'],
      technique: ['hand-painted', 'kachni-line-work'],
      colourFamily: ['vermilion', 'charcoal'],
      sizeClass: 'medium',
      room: ['living-room'],
      occasion: ['housewarming'],
      care: ['keep-out-of-direct-sun', 'frame-under-glass'],
    },
    variants: oneVariant({
      variantSlug: 'unframed',
      sku: 'MM-FIG-004',
      title: 'Unframed sheet',
      weightGrams: 180,
      dimensionsMm: { w: 560, h: 760, d: 2 },
      prices: [inr(2600000n, 1100000n)],
      inventoryQuantity: 0,
    }),
  },

  // ── madhubani-mithila › mithila-small-works ───────────────────────────────────────────
  {
    // The blank-subtitle PUBLISHED fixture (phase 06b §2.1) — phase 07 omits the line.
    slug: 'sparrow-pair-on-handmade-paper',
    title: 'Sparrow Pair on Handmade Paper',
    subtitle: null,
    description:
      'A small Mithila ink drawing, 13 by 18 cm: two sparrows on a single kachni line, on unbleached handmade paper.',
    story:
      'Six honest hours of nib work. Small works are how I keep my line hand steady between the big sheets.',
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: 'mithila-small-works',
    status: 'PUBLISHED',
    leadTimeDays: 1,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '6',
    publishedDaysAgo: 12,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Ink on handmade paper',
    isHandmadeDeclaration: true,
    netWeightGrams: 40,
    customsValueUsdMinor: 1900n,
    piece: {
      uniqueNotes:
        'The smaller sparrow took two strokes for its eye where one was meant; the second sits just proud of the first.',
      dimensionsMm: { w: 130, h: 180, d: 2 },
    },
    // Phase 10a §2.7: the NO-PLACEHOLDER fixture — provenance present, but surfaceMedium,
    // sourceName and materialLotId deliberately ABSENT (AC 5: no row may render for them).
    provenance: {
      inspiration:
        'Two sparrows landed on the sill while I was ruling borders, and I gave them the next hour instead.',
      materials: [{ materialTagSlug: 'ink', detail: 'lamp-black ink, mixed thin for the nib' }],
      technique: [
        { techniqueTagSlug: 'kachni-line-work', detail: 'kachni line work in one sitting' },
      ],
    },
    tags: {
      material: ['ink', 'handmade-paper'],
      technique: ['hand-painted', 'kachni-line-work'],
      colourFamily: ['monochrome'],
      sizeClass: 'mini',
      room: ['study'],
      occasion: ['just-because'],
      care: ['keep-out-of-direct-sun', 'frame-under-glass'],
    },
    variants: oneVariant({
      variantSlug: 'unframed',
      sku: 'MM-SML-001',
      title: 'Unframed sheet',
      weightGrams: 40,
      dimensionsMm: { w: 130, h: 180, d: 2 },
      prices: [inr(150000n, 60000n)],
      inventoryQuantity: 1,
    }),
  },
  {
    slug: 'little-peacock-in-godna-dots',
    title: 'Little Peacock in Godna Dots',
    subtitle: 'A pocket peacock built from dot rings',
    description:
      'A small Mithila painting, 15 by 20 cm: a peacock built entirely from concentric godna dot rings in indigo and green.',
    story:
      'Godna dots ask for patience more than skill. Count the rings in the tail and you will find where mine ran out.',
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: 'mithila-small-works',
    status: 'PUBLISHED',
    leadTimeDays: 1,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '8',
    publishedDaysAgo: 11,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Natural pigments on handmade paper',
    isHandmadeDeclaration: true,
    netWeightGrams: 45,
    customsValueUsdMinor: 2200n,
    piece: {
      uniqueNotes: 'One dot ring drifts out of round at the tail; count them and you will find it.',
      dimensionsMm: { w: 150, h: 200, d: 2 },
    },
    tags: {
      material: ['natural-pigment', 'handmade-paper'],
      technique: ['hand-painted', 'godna-dot-work'],
      colourFamily: ['indigo', 'forest-green'],
      sizeClass: 'small',
      room: ['study', 'hallway'],
      occasion: ['birthday', 'just-because'],
      care: ['keep-out-of-direct-sun', 'frame-under-glass'],
    },
    variants: oneVariant({
      variantSlug: 'unframed',
      sku: 'MM-SML-002',
      title: 'Unframed sheet',
      weightGrams: 45,
      dimensionsMm: { w: 150, h: 200, d: 2 },
      prices: [inr(180000n, 70000n)],
      inventoryQuantity: 1,
    }),
  },
  {
    slug: 'two-fish-for-good-luck',
    title: 'Two Fish for Good Luck',
    subtitle: 'The paired fish of Mithila, for doorways and desks',
    description:
      'A small Mithila painting, 13 by 18 cm: the paired fish of good fortune in vermilion and indigo, inside a rope border.',
    story:
      'Paired fish go beside a door in Mithila, so luck knows where to enter. This one is sized for a bookshelf or a desk.',
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: 'mithila-small-works',
    status: 'PUBLISHED',
    leadTimeDays: 1,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '7',
    publishedDaysAgo: 10,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Natural pigments on handmade paper',
    isHandmadeDeclaration: true,
    netWeightGrams: 40,
    customsValueUsdMinor: 2700n,
    piece: {
      uniqueNotes:
        'A thumb-soft smudge of vermilion at the lower right corner, mine, from lifting the sheet too soon.',
      dimensionsMm: { w: 130, h: 180, d: 2 },
    },
    tags: {
      material: ['natural-pigment', 'handmade-paper'],
      technique: ['hand-painted', 'bharni-colour-fill'],
      colourFamily: ['vermilion', 'indigo'],
      sizeClass: 'mini',
      room: ['hallway', 'study'],
      occasion: ['housewarming', 'just-because'],
      care: ['keep-out-of-direct-sun', 'frame-under-glass'],
    },
    variants: oneVariant({
      variantSlug: 'unframed',
      sku: 'MM-SML-003',
      title: 'Unframed sheet',
      weightGrams: 40,
      dimensionsMm: { w: 130, h: 180, d: 2 },
      prices: [inr(220000n, 90000n)],
      inventoryQuantity: 1,
    }),
  },
  {
    slug: 'marigold-border-study',
    title: 'Marigold Border Study',
    subtitle: 'A border study in mustard and ochre, complete in itself',
    description:
      'A small Mithila border study, 15 by 20 cm: the marigold repeat in mustard and ochre, painted as a finished piece.',
    story:
      'Borders are where Mithila painting begins and ends. The motif repeats eleven times, not twelve; the sheet ran out and I closed it early.',
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: 'mithila-small-works',
    status: 'PUBLISHED',
    leadTimeDays: 1,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '5',
    publishedDaysAgo: 9,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Natural pigments on handmade paper',
    isHandmadeDeclaration: true,
    netWeightGrams: 45,
    customsValueUsdMinor: 3400n,
    piece: {
      uniqueNotes:
        'The border repeats eleven times, not twelve; the last motif ran out of sheet and I closed it early.',
      dimensionsMm: { w: 150, h: 200, d: 2 },
    },
    tags: {
      material: ['natural-pigment', 'handmade-paper'],
      technique: ['hand-painted', 'bharni-colour-fill'],
      colourFamily: ['mustard', 'ochre'],
      sizeClass: 'small',
      room: ['kitchen-dining'],
      occasion: ['diwali', 'just-because'],
      care: ['keep-out-of-direct-sun', 'frame-under-glass'],
    },
    variants: oneVariant({
      variantSlug: 'unframed',
      sku: 'MM-SML-004',
      title: 'Unframed sheet',
      weightGrams: 45,
      dimensionsMm: { w: 150, h: 200, d: 2 },
      prices: [inr(280000n, 110000n)],
      inventoryQuantity: 1,
    }),
  },
  {
    // NN-02 badge boundary: 5 of 12 remaining → "Small batch · 5 of 12 remaining".
    slug: 'festival-elephants-giclee-run',
    title: 'Festival Elephants, Small Giclée Print',
    subtitle: 'A small print of the procession, from a run of twelve',
    description:
      'A small giclée print of the festival elephant procession on archival cotton rag, 20 by 25 cm, from an unnumbered run of twelve.',
    story:
      'The original procession sheet went to a wedding in Patna. This little run keeps the elephants marching.',
    availabilityType: 'LIMITED_STOCK',
    categorySlug: 'mithila-small-works',
    status: 'PUBLISHED',
    leadTimeDays: 1,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: null,
    publishedDaysAgo: 15,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97019099',
    materialsDeclaration: 'Pigment inks on archival cotton rag paper',
    isHandmadeDeclaration: false,
    netWeightGrams: 60,
    customsValueUsdMinor: 2900n,
    batchSize: 12, // phase 7B §2.1 — available 5 of 12: the last badge-showing boundary (<= 5)
    piece: null,
    tags: {
      material: ['archival-print-paper'],
      technique: ['giclee-print'],
      colourFamily: ['multicolour'],
      sizeClass: 'small',
      room: ['study', 'hallway'],
      occasion: ['birthday', 'just-because'],
      care: ['keep-out-of-direct-sun', 'frame-under-glass'],
    },
    variants: oneVariant({
      variantSlug: 'print',
      sku: 'MM-SML-P01',
      title: 'Unnumbered print',
      weightGrams: 60,
      dimensionsMm: { w: 200, h: 250, d: 1 },
      prices: [inr(240000n, 90000n)],
      inventoryQuantity: 5,
    }),
  },
  {
    slug: 'a-small-godna-study-to-order',
    title: 'A Small Godna Study, to Order',
    subtitle: 'Dot work on handmade paper, made after you ask',
    description:
      'A small godna dot study painted to order on handmade paper, 15 by 20 cm. One motif, built ring by ring, the way the pattern asks.',
    story:
      'I paint a handful of these a month between the large sheets. Allow ten days; the rings go down one sitting at a time.',
    availabilityType: 'MADE_TO_ORDER',
    categorySlug: 'mithila-small-works',
    status: 'PUBLISHED',
    leadTimeDays: 10,
    capacitySlotsPerMonth: 6,
    leadTimeWhy:
      'The godna rings go down one sitting at a time, and the paper dries flat overnight between them.',
    editionNumber: null,
    hoursToMake: '4',
    publishedDaysAgo: 33,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Natural pigments on handmade paper',
    isHandmadeDeclaration: true,
    netWeightGrams: 45,
    customsValueUsdMinor: 3200n,
    piece: null,
    tags: {
      material: ['natural-pigment', 'handmade-paper'],
      technique: ['hand-painted', 'godna-dot-work'],
      colourFamily: ['charcoal', 'terracotta'],
      sizeClass: 'small',
      room: ['study'],
      occasion: ['just-because'],
      care: ['keep-out-of-direct-sun', 'frame-under-glass'],
    },
    variants: oneVariant({
      variantSlug: 'unframed',
      sku: 'MM-SML-MTO',
      title: 'Unframed sheet',
      weightGrams: 45,
      dimensionsMm: { w: 150, h: 200, d: 2 },
      prices: [inr(260000n, 100000n)],
      inventoryQuantity: 0,
      trackInventory: false,
    }),
  },

  // ── gond › gond-birds-and-beasts ──────────────────────────────────────────────────────
  {
    // Sibling pair 1, target: hornbill-in-the-flame-tree points here (painted the same month).
    slug: 'peacock-in-the-flame-tree',
    title: 'Peacock in the Flame Tree',
    subtitle: 'A Gond peacock in dot-and-dash, on canvas',
    description:
      'A Gond painting in acrylic on stretched canvas, 60 by 90 cm: a peacock in a flowering flame tree, the body filled with dot-and-dash infill.',
    story:
      'The dot-and-dash infill is my signature the way a raga has a gharana; you can read the village in it. Ninety-five hours, most of them dashes.',
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: 'gond-birds-and-beasts',
    status: 'PUBLISHED',
    leadTimeDays: 3,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '95',
    publishedDaysAgo: 42,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Acrylic paint on cotton canvas',
    isHandmadeDeclaration: true,
    netWeightGrams: 1200,
    customsValueUsdMinor: 57500n,
    piece: {
      uniqueNotes:
        'Two dashes in the tail feathers cross where they should run parallel; my hand answered the door and I kept the bar.',
      dimensionsMm: { w: 600, h: 900, d: 20 },
    },
    tags: {
      material: ['acrylic-paint', 'canvas'],
      technique: ['hand-painted', 'gond-dot-and-dash'],
      colourFamily: ['vermilion', 'forest-green', 'charcoal'],
      sizeClass: 'large',
      room: ['living-room', 'office-reception'],
      occasion: ['housewarming', 'corporate-gifting'],
      care: ['dust-gently', 'avoid-damp-walls'],
    },
    variants: oneVariant({
      variantSlug: 'stretched-canvas',
      sku: 'GD-BB-001',
      title: 'Stretched canvas',
      weightGrams: 1200,
      dimensionsMm: { w: 600, h: 900, d: 20 },
      prices: [inr(4800000n, 2100000n), fx('USD', 57500n), fx('GBP', 44500n), fx('EUR', 53500n)],
      inventoryQuantity: 1,
    }),
  },
  {
    // Sibling pair 1: painted the same month as the peacock — a close cousin, never an
    // edition mechanism (DM-13).
    slug: 'hornbill-in-the-flame-tree',
    title: 'Hornbill in the Flame Tree',
    subtitle: "The peacock's companion piece, painted the same month",
    description:
      'A Gond painting in acrylic on stretched canvas, 60 by 90 cm: a hornbill in the same flowering flame tree, its beak carrying the moon.',
    story:
      'I painted this the same month as Peacock in the Flame Tree, from the same tree outside the studio. Cousins, not twins.',
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: 'gond-birds-and-beasts',
    status: 'PUBLISHED',
    leadTimeDays: 3,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '90',
    publishedDaysAgo: 41,
    soldDaysAgo: null,
    siblingOfSlug: 'peacock-in-the-flame-tree',
    hsCode: '97011090',
    materialsDeclaration: 'Acrylic paint on cotton canvas',
    isHandmadeDeclaration: true,
    netWeightGrams: 1200,
    customsValueUsdMinor: 53900n,
    piece: {
      uniqueNotes:
        'The flame flowers on the left edge sit closer together than on its sibling canvas; the branch demanded it.',
      dimensionsMm: { w: 600, h: 900, d: 20 },
    },
    tags: {
      material: ['acrylic-paint', 'canvas'],
      technique: ['hand-painted', 'gond-dot-and-dash'],
      colourFamily: ['mustard', 'charcoal', 'forest-green'],
      sizeClass: 'large',
      room: ['living-room', 'office-reception'],
      occasion: ['housewarming', 'corporate-gifting'],
      care: ['dust-gently', 'avoid-damp-walls'],
    },
    variants: oneVariant({
      variantSlug: 'stretched-canvas',
      sku: 'GD-BB-002',
      title: 'Stretched canvas',
      weightGrams: 1200,
      dimensionsMm: { w: 600, h: 900, d: 20 },
      prices: [inr(4500000n, 2000000n), fx('USD', 53900n), fx('GBP', 41500n), fx('EUR', 49900n)],
      inventoryQuantity: 1,
    }),
  },
  {
    slug: 'the-deer-who-drank-the-moon',
    title: 'The Deer Who Drank the Moon',
    subtitle: 'A Gond telling on paper, in poster colour and ink',
    description:
      'A Gond painting on handmade paper, 56 by 76 cm: a deer bent to a black pool, the moon caught in the water between its antlers.',
    story:
      'A Pardhan Gond story my neighbour tells better than I paint it. The reflection took a second coat; the first dried patchy and I went again.',
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: 'gond-birds-and-beasts',
    status: 'PUBLISHED',
    leadTimeDays: 2,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '45',
    publishedDaysAgo: 25,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Poster colour and ink on handmade paper',
    isHandmadeDeclaration: true,
    netWeightGrams: 180,
    customsValueUsdMinor: 19500n,
    piece: {
      uniqueNotes:
        'The moon reflection is a second coat deeper than planned; the first dried patchy and I went again.',
      dimensionsMm: { w: 560, h: 760, d: 2 },
    },
    tags: {
      material: ['poster-colour', 'ink', 'handmade-paper'],
      technique: ['hand-painted', 'gond-dot-and-dash'],
      colourFamily: ['indigo', 'ivory'],
      sizeClass: 'medium',
      room: ['bedroom', 'study'],
      occasion: ['birthday'],
      care: ['keep-out-of-direct-sun', 'frame-under-glass'],
    },
    variants: oneVariant({
      variantSlug: 'unframed',
      sku: 'GD-BB-003',
      title: 'Unframed sheet',
      weightGrams: 180,
      dimensionsMm: { w: 560, h: 760, d: 2 },
      prices: [inr(1600000n, 650000n)],
      inventoryQuantity: 1,
    }),
  },
  {
    slug: 'a-gond-bird-in-a-fixed-format',
    title: 'A Gond Bird, in a Fixed Format',
    subtitle: "One bird, 30 by 40, in the dot-and-dash of my teacher's village",
    description:
      'A single Gond bird painted to order on handmade paper, 30 by 40 cm, filled with the dot-and-dash infill. The format is fixed; the bird is never the same twice.',
    story:
      'You ask, and a bird arrives in about two weeks. I decide the bird on the morning I start, which is the only honest way I know to repeat myself.',
    availabilityType: 'MADE_TO_ORDER',
    categorySlug: 'gond-birds-and-beasts',
    status: 'PUBLISHED',
    leadTimeDays: 14,
    capacitySlotsPerMonth: 4,
    leadTimeWhy:
      'The dot-and-dash infill cannot be hurried — each band dries before the next goes on.',
    editionNumber: null,
    hoursToMake: '12',
    publishedDaysAgo: 47,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Poster colour and ink on handmade paper',
    isHandmadeDeclaration: true,
    netWeightGrams: 90,
    customsValueUsdMinor: 10500n,
    piece: null,
    tags: {
      material: ['poster-colour', 'handmade-paper'],
      technique: ['hand-painted', 'gond-dot-and-dash'],
      colourFamily: ['multicolour'],
      sizeClass: 'small',
      room: ['study', 'hallway'],
      occasion: ['birthday', 'just-because'],
      care: ['keep-out-of-direct-sun', 'frame-under-glass'],
    },
    variants: oneVariant({
      variantSlug: 'unframed',
      sku: 'GD-BB-MTO',
      title: 'Unframed sheet',
      weightGrams: 90,
      dimensionsMm: { w: 300, h: 400, d: 2 },
      prices: [inr(850000n, 350000n)],
      inventoryQuantity: 0,
      trackInventory: false,
    }),
  },
  {
    // NN-02 badge boundary AND the phase 7B §2.2 available-subtracts-reserved fixture:
    // quantity 6, reservedQuantity 2, batchSize 12 — available = 4, so the badge is
    // "Small batch (U+00B7) 4 of 12 remaining", never computed from raw quantity 6.
    slug: 'gond-birds-giclee-run',
    title: 'Gond Birds, Giclée Print',
    subtitle: 'Nine birds on one sheet, from a run of twelve',
    description:
      'A giclée print of the nine-bird Gond sheet on archival cotton rag, 40 by 50 cm, from an unnumbered run of twelve.',
    story:
      'The nine-bird original hangs in my own hallway and is not for sale; this run is how it travels.',
    availabilityType: 'LIMITED_STOCK',
    categorySlug: 'gond-birds-and-beasts',
    status: 'PUBLISHED',
    leadTimeDays: 2,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: null,
    publishedDaysAgo: 14,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97019099',
    materialsDeclaration: 'Pigment inks on archival cotton rag paper',
    isHandmadeDeclaration: false,
    netWeightGrams: 110,
    customsValueUsdMinor: 10900n,
    batchSize: 12, // phase 7B §2.1 — the original run of twelve
    piece: null,
    tags: {
      material: ['archival-print-paper'],
      technique: ['giclee-print'],
      colourFamily: ['multicolour'],
      sizeClass: 'medium',
      room: ['living-room', 'study'],
      occasion: ['housewarming'],
      care: ['keep-out-of-direct-sun', 'frame-under-glass'],
    },
    variants: oneVariant({
      variantSlug: 'print',
      sku: 'GD-BB-P01',
      title: 'Unnumbered print',
      weightGrams: 110,
      dimensionsMm: { w: 400, h: 500, d: 1 },
      prices: [inr(900000n, 300000n)],
      inventoryQuantity: 6,
      inventoryReservedQuantity: 2, // phase 7B §2.2 — available = 6 − 2 = 4 of 12
    }),
  },

  // ── gond › gond-trees-and-forest ──────────────────────────────────────────────────────
  {
    slug: 'the-mahua-tree-at-night',
    title: 'The Mahua Tree at Night',
    subtitle: 'The tree that feeds the village, under a charcoal sky',
    description:
      'A Gond painting in acrylic on stretched canvas, 60 by 90 cm: the mahua tree at night, its canopy built from interlocking animals.',
    story:
      'Mahua feeds the village in famine and in festival. I hid seven animals in the canopy; visitors usually find five.',
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: 'gond-trees-and-forest',
    status: 'PUBLISHED',
    leadTimeDays: 3,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '110',
    publishedDaysAgo: 38,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Acrylic paint on cotton canvas',
    isHandmadeDeclaration: true,
    netWeightGrams: 1200,
    customsValueUsdMinor: 64500n,
    piece: {
      uniqueNotes:
        'A hairline of bare canvas follows the left edge of the trunk where two colour fields never quite met.',
      dimensionsMm: { w: 600, h: 900, d: 20 },
    },
    tags: {
      material: ['acrylic-paint', 'canvas'],
      technique: ['hand-painted', 'gond-dot-and-dash'],
      colourFamily: ['charcoal', 'indigo', 'mustard'],
      sizeClass: 'large',
      room: ['living-room', 'office-reception'],
      occasion: ['housewarming', 'corporate-gifting'],
      care: ['dust-gently', 'avoid-damp-walls'],
    },
    variants: oneVariant({
      variantSlug: 'stretched-canvas',
      sku: 'GD-TF-001',
      title: 'Stretched canvas',
      weightGrams: 1200,
      dimensionsMm: { w: 600, h: 900, d: 20 },
      prices: [inr(5400000n, 2400000n)],
      inventoryQuantity: 1,
    }),
  },
  {
    slug: 'roots-that-hold-the-river',
    title: 'Roots That Hold the River',
    subtitle: 'Roots and water woven into one Gond current',
    description:
      'A Gond painting on handmade paper, 56 by 76 cm: a banyan whose roots braid into the river they drink from.',
    story:
      'My grandfather said the roots hold the river in place, not the other way round. The white current broke mid-sheet where the nib ran dry, and the break stayed honest.',
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: 'gond-trees-and-forest',
    status: 'PUBLISHED',
    leadTimeDays: 2,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '38',
    publishedDaysAgo: 20,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Poster colour and ink on handmade paper',
    isHandmadeDeclaration: true,
    netWeightGrams: 180,
    customsValueUsdMinor: 16900n,
    piece: {
      uniqueNotes:
        "The river's white line breaks for a finger's width mid-sheet; the nib ran dry and the break stayed honest.",
      dimensionsMm: { w: 560, h: 760, d: 2 },
    },
    tags: {
      material: ['poster-colour', 'ink', 'handmade-paper'],
      technique: ['hand-painted', 'gond-dot-and-dash'],
      colourFamily: ['forest-green', 'indigo'],
      sizeClass: 'medium',
      room: ['study', 'bedroom'],
      occasion: ['housewarming'],
      care: ['keep-out-of-direct-sun', 'frame-under-glass'],
    },
    variants: oneVariant({
      variantSlug: 'unframed',
      sku: 'GD-TF-002',
      title: 'Unframed sheet',
      weightGrams: 180,
      dimensionsMm: { w: 560, h: 760, d: 2 },
      prices: [inr(1400000n, 550000n)],
      inventoryQuantity: 1,
    }),
  },
  {
    slug: 'the-first-forest',
    title: 'The First Forest',
    subtitle: 'The origin forest of the Gond telling, on canvas',
    description:
      'A Gond painting in acrylic on stretched canvas, 60 by 90 cm: the first forest rising out of the first seed, every tree an animal.',
    story:
      "The origin story every Pardhan Gond painter returns to. This canvas found its home in a collector's study; the archive keeps its record and its certificate.",
    availabilityType: 'SOLD_ARCHIVED',
    categorySlug: 'gond-trees-and-forest',
    status: 'PUBLISHED',
    leadTimeDays: 3,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '100',
    publishedDaysAgo: 240,
    soldDaysAgo: 200,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Acrylic paint on cotton canvas',
    isHandmadeDeclaration: true,
    netWeightGrams: 1200,
    customsValueUsdMinor: 61900n,
    piece: {
      uniqueNotes:
        'The lowest branch carries a second outline, a ghost of the first drawing underneath.',
      dimensionsMm: { w: 600, h: 900, d: 20 },
    },
    tags: {
      material: ['acrylic-paint', 'canvas'],
      technique: ['hand-painted', 'gond-dot-and-dash'],
      colourFamily: ['forest-green', 'charcoal', 'ochre'],
      sizeClass: 'large',
      room: ['living-room'],
      occasion: ['housewarming'],
      care: ['dust-gently', 'avoid-damp-walls'],
    },
    variants: oneVariant({
      variantSlug: 'stretched-canvas',
      sku: 'GD-TF-003',
      title: 'Stretched canvas',
      weightGrams: 1200,
      dimensionsMm: { w: 600, h: 900, d: 20 },
      prices: [inr(5200000n, 2300000n)],
      inventoryQuantity: 0,
    }),
  },

  // ── gond › gond-narrative ─────────────────────────────────────────────────────────────
  {
    slug: 'the-origin-of-the-crow',
    title: 'The Origin of the Crow',
    subtitle: 'Why the crow is black, told in four registers',
    description:
      'A Gond narrative painting on handmade paper, 56 by 76 cm: the story of how the crow got its colour, told in four horizontal registers.',
    story:
      'Four registers, read bottom to top like the story is climbing. Register three leans a degree off true; the story bent and the border bent with it.',
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: 'gond-narrative',
    status: 'PUBLISHED',
    leadTimeDays: 2,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '52',
    publishedDaysAgo: 28,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Poster colour and ink on handmade paper',
    isHandmadeDeclaration: true,
    netWeightGrams: 180,
    customsValueUsdMinor: 22900n,
    piece: {
      uniqueNotes:
        'Register three leans a degree off true; the story bent and the border bent with it.',
      dimensionsMm: { w: 560, h: 760, d: 2 },
    },
    tags: {
      material: ['poster-colour', 'ink', 'handmade-paper'],
      technique: ['hand-painted', 'gond-dot-and-dash'],
      colourFamily: ['charcoal', 'mustard'],
      sizeClass: 'medium',
      room: ['study', 'living-room'],
      occasion: ['just-because'],
      care: ['keep-out-of-direct-sun', 'frame-under-glass'],
    },
    variants: oneVariant({
      variantSlug: 'unframed',
      sku: 'GD-NR-001',
      title: 'Unframed sheet',
      weightGrams: 180,
      dimensionsMm: { w: 560, h: 760, d: 2 },
      prices: [inr(1900000n, 800000n)],
      inventoryQuantity: 1,
    }),
  },
  {
    slug: 'song-of-the-seven-brothers',
    title: 'Song of the Seven Brothers',
    subtitle: 'Seven brothers, seven trees, one song line on canvas',
    description:
      'A Gond narrative painting in acrylic on stretched canvas, 60 by 90 cm: seven brothers become seven trees under one continuous song line of stars.',
    story:
      'The song line runs unbroken from the first brother to the last; I held my breath for the long passes. By the seventh tree the bamboo stylus had worn round, and its dots grew.',
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: 'gond-narrative',
    status: 'PUBLISHED',
    leadTimeDays: 3,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '85',
    publishedDaysAgo: 36,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Acrylic paint on cotton canvas',
    isHandmadeDeclaration: true,
    netWeightGrams: 1200,
    customsValueUsdMinor: 48900n,
    piece: {
      uniqueNotes:
        "The seventh tree's dots are a touch larger; by then the bamboo stylus had worn round.",
      dimensionsMm: { w: 600, h: 900, d: 20 },
    },
    tags: {
      material: ['acrylic-paint', 'canvas'],
      technique: ['hand-painted', 'gond-dot-and-dash'],
      colourFamily: ['indigo', 'ivory', 'terracotta'],
      sizeClass: 'large',
      room: ['living-room', 'office-reception'],
      occasion: ['housewarming', 'corporate-gifting'],
      care: ['dust-gently', 'avoid-damp-walls'],
    },
    variants: oneVariant({
      variantSlug: 'stretched-canvas',
      sku: 'GD-NR-002',
      title: 'Stretched canvas',
      weightGrams: 1200,
      dimensionsMm: { w: 600, h: 900, d: 20 },
      prices: [inr(4100000n, 1800000n)],
      inventoryQuantity: 1,
    }),
  },
  {
    // NN-02 badge boundary: 9 of 12 remaining → NO badge (never staged, only true and <= 5).
    slug: 'gond-night-sky-giclee-run',
    title: 'Gond Night Sky, Giclée Print',
    subtitle: 'The star field from Song of the Seven Brothers, as a print',
    description:
      'A giclée print of the star field from Song of the Seven Brothers on archival cotton rag, 30 by 40 cm, from an unnumbered run of twelve.',
    story: 'People kept asking for the sky alone, so the sky alone is what this run carries.',
    availabilityType: 'LIMITED_STOCK',
    categorySlug: 'gond-narrative',
    status: 'PUBLISHED',
    leadTimeDays: 1,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: null,
    publishedDaysAgo: 13,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97019099',
    materialsDeclaration: 'Pigment inks on archival cotton rag paper',
    isHandmadeDeclaration: false,
    netWeightGrams: 90,
    customsValueUsdMinor: 4500n,
    batchSize: 12, // phase 7B §2.1 — 9 available of 12: the no-badge boundary (> 5)
    piece: null,
    tags: {
      material: ['archival-print-paper'],
      technique: ['giclee-print'],
      colourFamily: ['indigo', 'ivory'],
      sizeClass: 'small',
      room: ['bedroom', 'study'],
      occasion: ['birthday', 'just-because'],
      care: ['keep-out-of-direct-sun', 'frame-under-glass'],
    },
    variants: oneVariant({
      variantSlug: 'print',
      sku: 'GD-NR-P01',
      title: 'Unnumbered print',
      weightGrams: 90,
      dimensionsMm: { w: 300, h: 400, d: 1 },
      prices: [inr(380000n, 130000n)],
      inventoryQuantity: 9,
    }),
  },

  // ── pichwai-kalamkari › pichwai-devotional ────────────────────────────────────────────
  {
    // The lakh-grouping fixture: default INR price exactly 12000000n (₹1,20,000) — the only
    // above-60000 band member, and the 120 x 180 statement cloth (AMENDMENT-02 §5).
    slug: 'srinathji-at-sharad-purnima',
    title: 'Srinathji at Sharad Purnima',
    subtitle: 'A full-moon pichwai on cotton, 120 by 180',
    description:
      'A statement pichwai of Srinathji under the sharad full moon, hand-painted in natural pigments on cotton cloth, 120 by 180 cm.',
    story:
      'The largest cloth I have painted: two hundred and forty hours across one winter. The moon is ground shell white; the dark ground is indigo laid over iron black.',
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: 'pichwai-devotional',
    status: 'PUBLISHED',
    leadTimeDays: 3,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '240',
    publishedDaysAgo: 58,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Natural mineral pigments on cotton cloth',
    isHandmadeDeclaration: true,
    netWeightGrams: 2600,
    customsValueUsdMinor: 145000n,
    piece: {
      uniqueNotes:
        'A faint tide line in the indigo ground near the lower left border, where the winter dye bath cooled overnight.',
      dimensionsMm: { w: 1200, h: 1800, d: 3 },
    },
    tags: {
      material: ['natural-pigment', 'cotton-cloth'],
      technique: ['hand-painted'],
      colourFamily: ['indigo', 'ivory', 'forest-green'],
      sizeClass: 'statement',
      room: ['pooja-room', 'living-room'],
      occasion: ['diwali', 'housewarming'],
      care: ['keep-out-of-direct-sun', 'roll-do-not-fold'],
    },
    variants: oneVariant({
      variantSlug: 'rolled-cloth',
      sku: 'PK-DEV-001',
      title: 'Rolled cloth',
      weightGrams: 2600,
      dimensionsMm: { w: 1200, h: 1800, d: 3 },
      prices: [
        inr(12000000n, 6500000n),
        fx('USD', 150000n),
        fx('GBP', 115000n),
        fx('EUR', 135000n),
      ],
      inventoryQuantity: 1,
    }),
  },
  {
    // Sibling pair 2: the canon §5.1 re-list story — a new piece cross-linked to the SOLD
    // cousin below (a close sibling, not an identical twin).
    slug: 'evening-aarti-with-lotus-garlands',
    title: 'Evening Aarti with Lotus Garlands',
    subtitle: 'Lamps and lotus garlands for the evening darshan',
    description:
      'A pichwai on cotton cloth, 56 by 76 cm: the evening aarti, oil lamps in two rows and lotus garlands swagged between the pillars.',
    story:
      'I painted this after Srinathji with the Morning Cows found its home; the evening lamps answer that morning. A cousin of the sold cloth, not a copy.',
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: 'pichwai-devotional',
    status: 'PUBLISHED',
    leadTimeDays: 3,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '65',
    publishedDaysAgo: 8,
    soldDaysAgo: null,
    siblingOfSlug: 'srinathji-with-the-morning-cows',
    hsCode: '97011090',
    materialsDeclaration: 'Natural mineral pigments on cotton cloth',
    isHandmadeDeclaration: true,
    netWeightGrams: 300,
    customsValueUsdMinor: 34900n,
    piece: {
      uniqueNotes: 'One lamp flame doubled where the brush paused; it now leads the row.',
      dimensionsMm: { w: 560, h: 760, d: 3 },
    },
    tags: {
      material: ['natural-pigment', 'cotton-cloth'],
      technique: ['hand-painted'],
      colourFamily: ['vermilion', 'ivory', 'forest-green'],
      sizeClass: 'medium',
      room: ['pooja-room', 'living-room'],
      occasion: ['diwali', 'wedding'],
      care: ['keep-out-of-direct-sun', 'roll-do-not-fold'],
    },
    variants: oneVariant({
      variantSlug: 'rolled-cloth',
      sku: 'PK-DEV-002',
      title: 'Rolled cloth',
      weightGrams: 300,
      dimensionsMm: { w: 560, h: 760, d: 3 },
      prices: [inr(2900000n, 1300000n)],
      inventoryQuantity: 1,
    }),
  },
  {
    slug: 'morning-darshan-in-winter',
    title: 'Morning Darshan in Winter',
    subtitle: 'The winter darshan, wrapped in quilted robes',
    description:
      'A pichwai on cotton cloth, 56 by 76 cm: the winter morning darshan, the deity wrapped in quilted robes against the cold.',
    story:
      'In winter the shrine is dressed the way a grandmother dresses a child. The quilting grid drifts off square across the chest fold, exactly as real quilting does.',
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: 'pichwai-devotional',
    status: 'PUBLISHED',
    leadTimeDays: 3,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '60',
    publishedDaysAgo: 26,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Natural mineral pigments on cotton cloth',
    isHandmadeDeclaration: true,
    netWeightGrams: 300,
    customsValueUsdMinor: 28900n,
    piece: {
      uniqueNotes: 'The quilting grid on the robe drifts off square across the chest fold.',
      dimensionsMm: { w: 560, h: 760, d: 3 },
    },
    tags: {
      material: ['natural-pigment', 'cotton-cloth'],
      technique: ['hand-painted'],
      colourFamily: ['ivory', 'terracotta', 'indigo'],
      sizeClass: 'medium',
      room: ['pooja-room', 'bedroom'],
      occasion: ['diwali'],
      care: ['keep-out-of-direct-sun', 'roll-do-not-fold'],
    },
    variants: oneVariant({
      variantSlug: 'rolled-cloth',
      sku: 'PK-DEV-003',
      title: 'Rolled cloth',
      weightGrams: 300,
      dimensionsMm: { w: 560, h: 760, d: 3 },
      prices: [inr(2400000n, 1000000n)],
      inventoryQuantity: 1,
    }),
  },
  {
    slug: 'srinathji-with-the-morning-cows',
    title: 'Srinathji with the Morning Cows',
    subtitle: 'The morning cows crowd the gate for darshan',
    description:
      'A pichwai on cotton cloth, 60 by 90 cm: the morning cows crowding the shrine gate, bells and garlands in shell gold.',
    story:
      'The morning cloth that started the evening one. It found its home abroad; the archive keeps its photographs, its flaw and its certificate.',
    availabilityType: 'SOLD_ARCHIVED',
    categorySlug: 'pichwai-devotional',
    status: 'PUBLISHED',
    leadTimeDays: 3,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '95',
    publishedDaysAgo: 130,
    soldDaysAgo: 90,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Natural mineral pigments on cotton cloth',
    isHandmadeDeclaration: true,
    netWeightGrams: 400,
    customsValueUsdMinor: 66900n,
    piece: {
      uniqueNotes: 'A pale halo rings the third cow where an earlier ear was painted out.',
      dimensionsMm: { w: 600, h: 900, d: 3 },
    },
    tags: {
      material: ['natural-pigment', 'cotton-cloth'],
      technique: ['hand-painted'],
      colourFamily: ['ivory', 'forest-green', 'ochre'],
      sizeClass: 'large',
      room: ['pooja-room', 'living-room'],
      occasion: ['diwali', 'housewarming'],
      care: ['keep-out-of-direct-sun', 'roll-do-not-fold'],
    },
    variants: oneVariant({
      variantSlug: 'rolled-cloth',
      sku: 'PK-DEV-004',
      title: 'Rolled cloth',
      weightGrams: 400,
      dimensionsMm: { w: 600, h: 900, d: 3 },
      prices: [inr(5600000n, 2500000n)],
      inventoryQuantity: 0,
    }),
  },

  // ── pichwai-kalamkari › pichwai-lotus-and-cows ────────────────────────────────────────
  {
    slug: 'lotus-pond-in-monsoon',
    title: 'Lotus Pond in Monsoon',
    subtitle: 'The pond at full flood, lotus heads riding high',
    description:
      'A pichwai on cotton cloth, 60 by 90 cm: the lotus pond at full monsoon flood, the flower heads riding high on black water.',
    story:
      'Rain caught the top edge on the drying terrace; three drops bloomed in the wash and stayed. The monsoon signed it before I did.',
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: 'pichwai-lotus-and-cows',
    status: 'PUBLISHED',
    leadTimeDays: 3,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '75',
    publishedDaysAgo: 32,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Natural mineral pigments on cotton cloth',
    isHandmadeDeclaration: true,
    netWeightGrams: 400,
    customsValueUsdMinor: 39500n,
    piece: {
      uniqueNotes:
        'Three raindrops bloomed in the top wash on the drying terrace and stayed; the monsoon signed it before I did.',
      dimensionsMm: { w: 600, h: 900, d: 3 },
    },
    tags: {
      material: ['natural-pigment', 'cotton-cloth'],
      technique: ['hand-painted'],
      colourFamily: ['indigo', 'ivory', 'forest-green'],
      sizeClass: 'large',
      room: ['living-room', 'bedroom'],
      occasion: ['housewarming', 'anniversary'],
      care: ['keep-out-of-direct-sun', 'roll-do-not-fold'],
    },
    variants: oneVariant({
      variantSlug: 'rolled-cloth',
      sku: 'PK-LTC-001',
      title: 'Rolled cloth',
      weightGrams: 400,
      dimensionsMm: { w: 600, h: 900, d: 3 },
      prices: [inr(3300000n, 1400000n)],
      inventoryQuantity: 1,
    }),
  },
  {
    slug: 'the-herd-comes-home',
    title: 'The Herd Comes Home',
    subtitle: 'Cows in file at dusk, bells almost audible',
    description:
      'A pichwai on cotton cloth, 56 by 76 cm: the herd filing home at dusk, every bell painted in shell gold except the last.',
    story:
      'The lead cow wears a silver bell where the rest wear gold; the shell gold ran out at the last bell and I finished honestly.',
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: 'pichwai-lotus-and-cows',
    status: 'PUBLISHED',
    leadTimeDays: 3,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '58',
    publishedDaysAgo: 21,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Natural mineral pigments on cotton cloth',
    isHandmadeDeclaration: true,
    netWeightGrams: 300,
    customsValueUsdMinor: 24900n,
    piece: {
      uniqueNotes:
        "The lead cow's bell is silver where the rest are gold; the shell gold ran out at the last bell.",
      dimensionsMm: { w: 560, h: 760, d: 3 },
    },
    tags: {
      material: ['natural-pigment', 'cotton-cloth'],
      technique: ['hand-painted'],
      colourFamily: ['ochre', 'ivory', 'terracotta'],
      sizeClass: 'medium',
      room: ['living-room', 'kitchen-dining'],
      occasion: ['housewarming', 'diwali'],
      care: ['keep-out-of-direct-sun', 'roll-do-not-fold'],
    },
    variants: oneVariant({
      variantSlug: 'rolled-cloth',
      sku: 'PK-LTC-002',
      title: 'Rolled cloth',
      weightGrams: 300,
      dimensionsMm: { w: 560, h: 760, d: 3 },
      prices: [inr(2100000n, 850000n)],
      inventoryQuantity: 1,
    }),
  },
  {
    // capacitySlotsPerMonth = 1 — the phase 36 full-month fixture. Named in the 06b report.
    slug: 'a-lotus-pichwai-to-order',
    title: 'A Lotus Pichwai, Painted to Order',
    subtitle: 'One commission-format cloth a month, sixty by ninety',
    description:
      'A lotus pichwai painted to order on cotton cloth, 60 by 90 cm. I take one a month, because that is the truth of what a pichwai asks.',
    story:
      'Forty-five days, one cloth, no queue-jumping. The lotus count changes with the season the cloth is painted in.',
    availabilityType: 'MADE_TO_ORDER',
    categorySlug: 'pichwai-lotus-and-cows',
    status: 'PUBLISHED',
    leadTimeDays: 45,
    capacitySlotsPerMonth: 1,
    leadTimeWhy:
      'A pichwai goes down in layers — ground, figures, then the fine white — and each layer dries for days before the next.',
    editionNumber: null,
    hoursToMake: '120',
    publishedDaysAgo: 52,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Natural mineral pigments on cotton cloth',
    isHandmadeDeclaration: true,
    netWeightGrams: 400,
    customsValueUsdMinor: 52500n,
    piece: null,
    tags: {
      material: ['natural-pigment', 'cotton-cloth'],
      technique: ['hand-painted'],
      colourFamily: ['indigo', 'ivory'],
      sizeClass: 'large',
      room: ['pooja-room', 'living-room'],
      occasion: ['wedding', 'housewarming'],
      care: ['keep-out-of-direct-sun', 'roll-do-not-fold'],
    },
    variants: oneVariant({
      variantSlug: 'rolled-cloth',
      sku: 'PK-LTC-MTO',
      title: 'Rolled cloth',
      weightGrams: 400,
      dimensionsMm: { w: 600, h: 900, d: 3 },
      prices: [inr(4400000n, 1900000n)],
      inventoryQuantity: 0,
      trackInventory: false,
    }),
  },

  // ── pichwai-kalamkari › kalamkari-narrative ───────────────────────────────────────────
  {
    slug: 'the-churning-of-the-ocean',
    title: 'The Churning of the Ocean',
    subtitle: 'Samudra manthan in kalam pen work and natural dye',
    description:
      'A kalamkari narrative cloth, 60 by 90 cm: the churning of the ocean drawn with the bamboo kalam and dyed in myrobalan, iron black and alizarin.',
    story:
      'Kalamkari is dyed, not painted; the cloth goes through the river and the pot more times than the kalam touches it. A hundred and thirty hours, most of them waiting on the dye.',
    availabilityType: 'ONE_OF_A_KIND',
    categorySlug: 'kalamkari-narrative',
    status: 'PUBLISHED',
    leadTimeDays: 3,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '130',
    publishedDaysAgo: 44,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Natural dyes on cotton cloth, hand-drawn with a bamboo kalam',
    isHandmadeDeclaration: true,
    netWeightGrams: 380,
    customsValueUsdMinor: 45500n,
    piece: {
      uniqueNotes:
        'The myrobalan mordant shows as a warm cast along the right selvedge, deeper than the left.',
      dimensionsMm: { w: 600, h: 900, d: 3 },
    },
    tags: {
      material: ['cotton-cloth', 'natural-pigment'],
      technique: ['kalam-pen-work', 'natural-dyeing', 'hand-painted'],
      colourFamily: ['terracotta', 'indigo', 'ivory'],
      sizeClass: 'large',
      room: ['living-room', 'office-reception'],
      occasion: ['housewarming', 'corporate-gifting'],
      care: ['keep-out-of-direct-sun', 'roll-do-not-fold'],
    },
    variants: oneVariant({
      variantSlug: 'rolled-cloth',
      sku: 'PK-KLM-001',
      title: 'Rolled cloth',
      weightGrams: 380,
      dimensionsMm: { w: 600, h: 900, d: 3 },
      prices: [inr(3800000n, 1600000n)],
      inventoryQuantity: 1,
    }),
  },
  {
    // NN-02 badge boundary: the LAST ONE — quantity 1 → "Last one".
    slug: 'kalamkari-panel-giclee-run',
    title: 'Kalamkari Vine Panel, Giclée Print',
    subtitle: 'The border vine from The Churning, as a print run of twelve',
    description:
      'A giclée print of the border vine from The Churning of the Ocean on archival cotton rag, 30 by 40 cm, from an unnumbered run of twelve.',
    story: 'The vine border took as long as the gods did. This run gives it a wall of its own.',
    availabilityType: 'LIMITED_STOCK',
    categorySlug: 'kalamkari-narrative',
    status: 'PUBLISHED',
    leadTimeDays: 1,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: null,
    publishedDaysAgo: 16,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97019099',
    materialsDeclaration: 'Pigment inks on archival cotton rag paper',
    isHandmadeDeclaration: false,
    netWeightGrams: 90,
    customsValueUsdMinor: 5500n,
    batchSize: 12, // phase 7B §2.1 — available 1 of 12: the "Last one" fixture
    piece: null,
    tags: {
      material: ['archival-print-paper'],
      technique: ['giclee-print'],
      colourFamily: ['terracotta', 'ivory'],
      sizeClass: 'small',
      room: ['hallway', 'study'],
      occasion: ['housewarming', 'just-because'],
      care: ['keep-out-of-direct-sun', 'frame-under-glass'],
    },
    variants: oneVariant({
      variantSlug: 'print',
      sku: 'PK-KLM-P01',
      title: 'Unnumbered print',
      weightGrams: 90,
      dimensionsMm: { w: 300, h: 400, d: 1 },
      prices: [inr(450000n, 150000n)],
      inventoryQuantity: 1,
    }),
  },
  {
    // Phase 9a §2.4 — THE THREE-VARIANT FIXTURE (9c renders the selector for this one):
    // real §7.7.2 axes (size × frame), one variant OUT OF STOCK (30 × 40 oak frame,
    // quantity 0 → the Notify-me state) and one combination that DOES NOT EXIST
    // (56 × 76 oak frame — "I don't make Plum in Large"). Piece-less, so the positional
    // piece/COA codes are untouched. batchSize is DELIBERATELY absent: the two sheet sizes
    // are separate print runs and a single product-level denominator would be a guessed
    // count (NN-02) — this is also AC 3's null-batchSize fixture (`Small batch`, no number).
    slug: 'churning-of-the-ocean-print-run',
    title: 'The Churning of the Ocean, Giclée Print',
    subtitle: 'The full narrative panel as an archival print, in two sizes',
    description:
      'A giclée print of The Churning of the Ocean on archival cotton rag, in two sheet sizes. The smaller sheet can come framed in oak; the larger ships rolled.',
    story:
      'The original took a season of kalam work and found its home early. This run keeps the story on more walls than one.',
    availabilityType: 'LIMITED_STOCK',
    categorySlug: 'kalamkari-narrative',
    status: 'PUBLISHED',
    leadTimeDays: 2,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: null,
    publishedDaysAgo: 90, // deliberately older than the six new-arrivals (recency is asserted)
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97019099',
    materialsDeclaration:
      'Pigment inks on archival cotton rag paper; kiln-dried oak on the framed option',
    isHandmadeDeclaration: false,
    netWeightGrams: 120,
    customsValueUsdMinor: 6500n,
    piece: null,
    tags: {
      material: ['archival-print-paper'],
      technique: ['giclee-print'],
      colourFamily: ['indigo', 'ivory'],
      sizeClass: 'medium',
      room: ['living-room', 'study'],
      occasion: ['just-because'],
      care: ['keep-out-of-direct-sun', 'frame-under-glass'],
    },
    variants: [
      {
        variantSlug: '30x40-cm-unframed',
        sku: 'PK-CHN-P30',
        title: '30 by 40 cm, unframed',
        optionValuesJson: { size: '30 x 40 cm', frame: 'Unframed' },
        weightGrams: 90,
        dimensionsMm: { w: 300, h: 400, d: 1 },
        position: 0,
        isDefault: true,
        prices: [inr(520000n, 210000n)],
        inventoryQuantity: 3,
        trackInventory: true,
      },
      {
        // The OUT-OF-STOCK combination (available = 0): §7.7.3's "shown, disabled with a
        // diagonal hairline, selecting it captures intent" chip and §7.8 row 7's CTA.
        variantSlug: '30x40-cm-oak-frame',
        sku: 'PK-CHN-P30F',
        title: '30 by 40 cm, oak frame',
        optionValuesJson: { size: '30 x 40 cm', frame: 'Oak frame' },
        weightGrams: 900,
        dimensionsMm: { w: 320, h: 420, d: 25 },
        position: 1,
        isDefault: false,
        prices: [inr(760000n, 330000n)],
        inventoryQuantity: 0,
        trackInventory: true,
      },
      // 56 × 76 oak frame deliberately DOES NOT EXIST — §7.7.3's "not made in Large" chip.
      {
        variantSlug: '56x76-cm-unframed',
        sku: 'PK-CHN-P56',
        title: '56 by 76 cm, unframed',
        optionValuesJson: { size: '56 x 76 cm', frame: 'Unframed' },
        weightGrams: 180,
        dimensionsMm: { w: 560, h: 760, d: 1 },
        position: 2,
        isDefault: false,
        prices: [inr(880000n, 370000n)],
        inventoryQuantity: 2,
        trackInventory: true,
      },
    ],
  },
  {
    slug: 'hanuman-carries-the-mountain',
    title: 'Hanuman Carries the Mountain',
    subtitle: 'Hanuman mid-flight, the mountain in one hand',
    description:
      'A kalamkari narrative cloth, 56 by 76 cm: Hanuman mid-flight with the herb mountain, the sky filled with kalam cross-hatching.',
    story:
      'Drawn in one long week of kalam work and dyed twice in indigo. It found its home in a Diwali gift; the archive keeps its record.',
    availabilityType: 'SOLD_ARCHIVED',
    categorySlug: 'kalamkari-narrative',
    status: 'PUBLISHED',
    leadTimeDays: 2,
    capacitySlotsPerMonth: null,
    editionNumber: null,
    hoursToMake: '80',
    publishedDaysAgo: 100,
    soldDaysAgo: 60,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Natural dyes on cotton cloth, hand-drawn with a bamboo kalam',
    isHandmadeDeclaration: true,
    netWeightGrams: 300,
    customsValueUsdMinor: 29900n,
    piece: {
      uniqueNotes: 'A dye shadow crosses the mountain where the cloth folded in the indigo vat.',
      dimensionsMm: { w: 560, h: 760, d: 3 },
    },
    tags: {
      material: ['cotton-cloth', 'natural-pigment'],
      technique: ['kalam-pen-work', 'natural-dyeing'],
      colourFamily: ['indigo', 'terracotta'],
      sizeClass: 'medium',
      room: ['living-room', 'pooja-room'],
      occasion: ['diwali'],
      care: ['keep-out-of-direct-sun', 'roll-do-not-fold'],
    },
    variants: oneVariant({
      variantSlug: 'rolled-cloth',
      sku: 'PK-KLM-002',
      title: 'Rolled cloth',
      weightGrams: 300,
      dimensionsMm: { w: 560, h: 760, d: 3 },
      prices: [inr(2500000n, 1050000n)],
      inventoryQuantity: 0,
    }),
  },
  {
    slug: 'a-kalamkari-panel-to-order',
    title: 'A Kalamkari Panel, to Order',
    subtitle: 'A narrative panel drawn with the kalam, made after you ask',
    description:
      'A kalamkari narrative panel drawn to order on cotton cloth, 40 by 60 cm. You choose the story; the kalam and the dye pots set the pace.',
    story:
      'A month, start to finish, because the dye must rest between baths. I write with the kalam the way my teacher wrote: slowly, and only once.',
    availabilityType: 'MADE_TO_ORDER',
    categorySlug: 'kalamkari-narrative',
    status: 'PUBLISHED',
    leadTimeDays: 30,
    capacitySlotsPerMonth: 2,
    leadTimeWhy:
      'The kalam work is drawn, dyed, washed and dyed again — the cloth rests between every bath.',
    editionNumber: null,
    hoursToMake: '35',
    publishedDaysAgo: 49,
    soldDaysAgo: null,
    siblingOfSlug: null,
    hsCode: '97011090',
    materialsDeclaration: 'Natural dyes on cotton cloth, hand-drawn with a bamboo kalam',
    isHandmadeDeclaration: true,
    netWeightGrams: 200,
    customsValueUsdMinor: 14500n,
    piece: null,
    tags: {
      material: ['cotton-cloth', 'natural-pigment'],
      technique: ['kalam-pen-work', 'natural-dyeing'],
      colourFamily: ['terracotta', 'indigo', 'ivory'],
      sizeClass: 'medium',
      room: ['living-room', 'study'],
      occasion: ['wedding', 'anniversary'],
      care: ['keep-out-of-direct-sun', 'roll-do-not-fold'],
    },
    variants: oneVariant({
      variantSlug: 'rolled-cloth',
      sku: 'PK-KLM-MTO',
      title: 'Rolled cloth',
      weightGrams: 200,
      dimensionsMm: { w: 400, h: 600, d: 3 },
      prices: [inr(1200000n, 500000n)],
      inventoryQuantity: 0,
      trackInventory: false,
    }),
  },
];

/** The default variant of a fixture — the partial unique guarantees exactly one in the DB. */
export function defaultVariant(fixture: SeedProduct): SeedVariant {
  const found = fixture.variants.find((variant) => variant.isDefault);
  if (found === undefined) {
    throw new Error(`seed fixture ${fixture.slug} has no default variant`);
  }
  return found;
}

/** The default variant's INR price — the price the price-band tag derives from (D1). */
export function defaultInrPrice(fixture: SeedProduct): SeedPrice {
  const found = defaultVariant(fixture).prices.find((price) => price.currency === 'INR');
  if (found === undefined) {
    throw new Error(`seed fixture ${fixture.slug} has no INR price on its default variant`);
  }
  return found;
}

/** Re-exported for verify.ts and the seed tests: the closed tag-type list of §2.4. */
export type SeedTagRef = { readonly type: TagType; readonly slug: string };

/**
 * Plant (or re-affirm) the Edition, the 42 Products, their variants, prices and inventory.
 * Idempotent: every insert is an upsert on the deterministic id (phase 06b §2). The whole
 * Product graph goes down inside the ONE seed transaction — the deferred 0007 triggers
 * (`trg_product_has_a_variant`, `trg_variant_has_inr_price`) check it at COMMIT.
 */
export async function seedProducts(
  tx: Tx,
  products: readonly SeedProduct[] = SEED_PRODUCTS,
): Promise<void> {
  const prefix = await seedPrefix(tx);
  const today = seedToday();
  const daysAgo = (days: number): Date => new Date(today.getTime() - days * MS_PER_DAY);

  // ── The Edition — LO-E-0001, size 12 (DM-13: editionSize lives HERE, nowhere else) ─────
  await tx
    .insert(edition)
    .values({
      id: seedEditionId(),
      editionCode: seedHumanCode(prefix, 'EDITION', 1),
      title: TREE_OF_LIFE_EDITION.title,
      editionSize: TREE_OF_LIFE_EDITION.editionSize,
    })
    .onConflictDoUpdate({
      target: edition.id,
      set: {
        editionCode: sql`excluded."editionCode"`,
        title: sql`excluded."title"`,
        editionSize: sql`excluded."editionSize"`,
      },
    });

  // ── The 43 Products, one batch (sibling self-FKs resolve at end of statement) ──────────
  const productRows = products.map((fixture) => ({
    id: seedProductId(fixture.slug),
    slug: fixture.slug,
    title: fixture.title,
    subtitle: fixture.subtitle,
    descriptionHtml: `<p>${fixture.description}</p>`,
    storyHtml: `<p>${fixture.story}</p>`,
    availabilityType: fixture.availabilityType,
    categoryId: seedCategoryId(fixture.categorySlug),
    leadTimeDays: fixture.leadTimeDays,
    capacitySlotsPerMonth: fixture.capacitySlotsPerMonth,
    leadTimeWhy: fixture.leadTimeWhy ?? null,
    releaseDate: null, // no PRE_ORDER is seeded (AMENDMENT-02 §5)
    restockPolicy: 'NEVER' as const,
    editionId: fixture.editionNumber === null ? null : seedEditionId(),
    editionNumber: fixture.editionNumber,
    hoursToMake: fixture.hoursToMake,
    // Phase 10a §2.7: the §12.1.1 document on three fixtures; null elsewhere (a partial
    // catalogue renders partially — the FR-PDP-602 publish gate is phase 35's).
    provenanceItemsJson: fixture.provenance ?? null,
    // TSG-01 toy-safety facts moved to the 1:1 ProductToySafety table (phase 35a). The
    // AMENDMENT-02 paintings-first catalogue has no `toys` leaves, so NO Product gets a
    // ProductToySafety row — the machinery is dormant, not deleted (§2.4a).
    hsCode: fixture.hsCode,
    countryOfOrigin: 'IN',
    materialsDeclaration: fixture.materialsDeclaration,
    isHandmadeDeclaration: fixture.isHandmadeDeclaration,
    netWeightGrams: fixture.netWeightGrams,
    customsValueUsdMinor: fixture.customsValueUsdMinor,
    siblingOfProductId:
      fixture.siblingOfSlug === null ? null : seedProductId(fixture.siblingOfSlug),
    isGiftable: true,
    isPersonalisable: false, // [BLOCKED: OQ-12]
    seoTitle: null,
    seoDescription: null,
    status: fixture.status,
    publishedAt: fixture.publishedDaysAgo === null ? null : daysAgo(fixture.publishedDaysAgo),
    soldAt: fixture.soldDaysAgo === null ? null : daysAgo(fixture.soldDaysAgo),
    // Phase 7B §2.2 — batchSize/pinnedPosition are fixture data; featuredScore is NOT set
    // here: seedFeaturedScores backfills it later in the same transaction, after the
    // Collections and Media it reads exist.
    batchSize: fixture.batchSize ?? null,
    pinnedPosition: fixture.pinnedPosition ?? null,
  }));

  await tx
    .insert(product)
    .values(productRows)
    .onConflictDoUpdate({
      target: product.id,
      set: {
        slug: sql`excluded."slug"`,
        title: sql`excluded."title"`,
        subtitle: sql`excluded."subtitle"`,
        descriptionHtml: sql`excluded."descriptionHtml"`,
        storyHtml: sql`excluded."storyHtml"`,
        availabilityType: sql`excluded."availabilityType"`,
        categoryId: sql`excluded."categoryId"`,
        leadTimeDays: sql`excluded."leadTimeDays"`,
        capacitySlotsPerMonth: sql`excluded."capacitySlotsPerMonth"`,
        leadTimeWhy: sql`excluded."leadTimeWhy"`,
        releaseDate: sql`excluded."releaseDate"`,
        restockPolicy: sql`excluded."restockPolicy"`,
        editionId: sql`excluded."editionId"`,
        editionNumber: sql`excluded."editionNumber"`,
        hoursToMake: sql`excluded."hoursToMake"`,
        provenanceItemsJson: sql`excluded."provenanceItemsJson"`,
        hsCode: sql`excluded."hsCode"`,
        countryOfOrigin: sql`excluded."countryOfOrigin"`,
        materialsDeclaration: sql`excluded."materialsDeclaration"`,
        isHandmadeDeclaration: sql`excluded."isHandmadeDeclaration"`,
        netWeightGrams: sql`excluded."netWeightGrams"`,
        customsValueUsdMinor: sql`excluded."customsValueUsdMinor"`,
        siblingOfProductId: sql`excluded."siblingOfProductId"`,
        isGiftable: sql`excluded."isGiftable"`,
        isPersonalisable: sql`excluded."isPersonalisable"`,
        seoTitle: sql`excluded."seoTitle"`,
        seoDescription: sql`excluded."seoDescription"`,
        status: sql`excluded."status"`,
        publishedAt: sql`excluded."publishedAt"`,
        soldAt: sql`excluded."soldAt"`,
        batchSize: sql`excluded."batchSize"`,
        pinnedPosition: sql`excluded."pinnedPosition"`,
        // featuredScore is deliberately absent: seedFeaturedScores recomputes it every run.
      },
    });

  // ── Variants (46), prices (INR mandatory + the 9 multi-currency sets), inventory ───────
  const variantRows = products.flatMap((fixture) =>
    fixture.variants.map((variant) => ({
      id: seedVariantId(fixture.slug, variant.variantSlug),
      productId: seedProductId(fixture.slug),
      sku: variant.sku,
      variantSlug: variant.variantSlug,
      title: variant.title,
      optionValuesJson: variant.optionValuesJson,
      weightGrams: variant.weightGrams,
      dimensionsMmJson: variant.dimensionsMm,
      gtin: null,
      position: variant.position,
      isDefault: variant.isDefault,
    })),
  );
  await tx
    .insert(productVariant)
    .values(variantRows)
    .onConflictDoUpdate({
      target: productVariant.id,
      set: {
        productId: sql`excluded."productId"`,
        sku: sql`excluded."sku"`,
        variantSlug: sql`excluded."variantSlug"`,
        title: sql`excluded."title"`,
        optionValuesJson: sql`excluded."optionValuesJson"`,
        weightGrams: sql`excluded."weightGrams"`,
        dimensionsMmJson: sql`excluded."dimensionsMmJson"`,
        gtin: sql`excluded."gtin"`,
        position: sql`excluded."position"`,
        isDefault: sql`excluded."isDefault"`,
      },
    });

  const priceRows = products.flatMap((fixture) =>
    fixture.variants.flatMap((variant) =>
      variant.prices.map((price) => ({
        id: seedVariantPriceId(fixture.slug, variant.variantSlug, price.currency),
        variantId: seedVariantId(fixture.slug, variant.variantSlug),
        currency: price.currency,
        priceMinor: price.priceMinor,
        compareAtPriceMinor: null, // never a staged discount (NN-01/NN-02)
        costFloorMinor: price.costFloorMinor,
      })),
    ),
  );
  await tx
    .insert(variantPrice)
    .values(priceRows)
    .onConflictDoUpdate({
      target: variantPrice.id,
      set: {
        variantId: sql`excluded."variantId"`,
        currency: sql`excluded."currency"`,
        priceMinor: sql`excluded."priceMinor"`,
        compareAtPriceMinor: sql`excluded."compareAtPriceMinor"`,
        costFloorMinor: sql`excluded."costFloorMinor"`,
      },
    });

  const inventoryRows = products.flatMap((fixture) =>
    fixture.variants.map((variant) => ({
      id: seedInventoryItemId(fixture.slug, variant.variantSlug),
      variantId: seedVariantId(fixture.slug, variant.variantSlug),
      quantity: variant.inventoryQuantity,
      // 0 everywhere except the phase 7B §2.2 badge fixture (gond-birds-giclee-run = 2) —
      // real Reservation rows are still phase 20's (phase 06b §2.3).
      reservedQuantity: variant.inventoryReservedQuantity ?? 0,
      location: 'STUDIO',
      trackInventory: variant.trackInventory,
    })),
  );
  await tx
    .insert(inventoryItem)
    .values(inventoryRows)
    .onConflictDoUpdate({
      target: inventoryItem.id,
      set: {
        variantId: sql`excluded."variantId"`,
        quantity: sql`excluded."quantity"`,
        reservedQuantity: sql`excluded."reservedQuantity"`,
        location: sql`excluded."location"`,
        trackInventory: sql`excluded."trackInventory"`,
      },
    });
}
