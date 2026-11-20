import { createStaticTransitEstimator } from '@repo/adapter-static-transit/transit';
import type {
  AvailabilityType,
  DimensionsMm,
  Money,
  PdpEditionView,
  PdpRepository,
  PdpVariantView,
  PdpView,
  StudioClosure,
  TransitEstimator,
  TransitRange,
} from '@repo/core';
import {
  composeDeliveryPromise,
  CurrencyUnpricedError,
  epochDayToUtcDate,
  firstDispatchableDayOfMonth,
  isoDateToEpochDay,
  istEpochDay,
  money,
  MtoHorizonExhaustedError,
  resolveAvailability,
  startOfMonthOffset,
  civilOf,
} from '@repo/core';
import { sql } from 'drizzle-orm';

import { db } from '../client';
import { DISPLAY_CURRENCY, STUDIO_COUNTRY } from './display-currency';

/**
 * The one implementation of `core/catalog`'s `PdpRepository` port (phase 9a §2.3 —
 * §7-local FR-PDP-007 / AC-PDP-02). Reads only. ONE round trip: a single parameterised
 * statement hydrates the Product, ALL its live variants with their INR prices, inventory
 * and Pieces, the Edition strip numbers, the open CapacityBooking counts for the horizon
 * months, and the three delivery-promise Settings — so the badge, the sub-line, the CTA,
 * the lead-time line and `schemaAvailability` are derived from one consistent snapshot and
 * can never disagree (a Piece sold between two requests flips ALL of them together on the
 * next read).
 *
 * The rules every read obeys:
 *  - DM-04: every table read — joins and subqueries included — filters `deletedAt IS NULL`.
 *  - Visibility: `status = 'PUBLISHED'` on a live leaf Category (the 07c/8b posture: DRAFT /
 *    soft-deleted / nonexistent are indistinguishable nulls → the route 404s).
 *  - DM-01: money crosses as text off the driver, becomes `bigint` → `Money`, and never
 *    touches a float. INR only this phase; a live variant with no INR row throws
 *    `CURRENCY_UNPRICED` (DM-12) — never a zero, never a conversion.
 *  - SM-03: the caller passes a `variantSlug` and nothing else; everything is re-derived
 *    here. An unknown slug falls back to the cheapest available variant — never a throw.
 */

type Executor = Pick<typeof db, 'execute'>;

// Phase 10a §2.5 adds `returnWindowDays` to the same one-round-trip read (FR-PDP-006:
// every returns day-count on the PDP interpolates from the Setting, never a literal 14).
const PROMISE_SETTING_KEYS = [
  'deliveryBufferDays',
  'studioClosureDates',
  'mtoHorizonMonths',
  'returnWindowDays',
];

type VariantRow = {
  id: string;
  variantSlug: string;
  sku: string;
  title: string;
  position: number;
  isDefault: boolean;
  optionValuesJson: unknown;
  weightGrams: number;
  dimensionsMmJson: DimensionsMm;
  priceMinor: string | null;
  compareAtPriceMinor: string | null;
  quantity: number | null;
  reservedQuantity: number | null;
  trackInventory: boolean | null;
  pieceCode: string | null;
};

type PdpRow = {
  product: {
    id: string;
    slug: string;
    title: string;
    subtitle: string | null;
    availabilityType: AvailabilityType;
    leadTimeDays: number;
    leadTimeWhy: string | null;
    capacitySlotsPerMonth: number | null;
    releaseDate: string | null;
    soldAt: string | null;
    batchSize: number | null;
    editionNumber: number | null;
    editionCode: string | null;
    editionSize: number | null;
    editionAvailable: number | null;
  };
  variants: VariantRow[] | null;
  openBookingsByMonth: Record<string, number> | null;
  settings: Record<string, unknown> | null;
};

/** `Setting.studioClosureDates` — validated structurally; a malformed row fails loudly. */
function parseClosures(value: unknown): StudioClosure[] {
  if (!Array.isArray(value)) {
    throw new Error('SETTING_MALFORMED: studioClosureDates must be a JSON array of ranges.');
  }
  return value.map((entry) => {
    const range = entry as { from?: unknown; to?: unknown };
    if (typeof range.from !== 'string' || typeof range.to !== 'string') {
      throw new Error('SETTING_MALFORMED: studioClosureDates entries need {from, to} dates.');
    }
    return { from: range.from, to: range.to };
  });
}

function requireNumberSetting(settings: Record<string, unknown>, key: string): number {
  const value = settings[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    // The 5a nextHumanCode posture: a missing/mistyped Setting row is a loud failure with a
    // token, never a silent literal fallback (NN-07).
    throw new Error(`SETTING_MISSING: '${key}' must be a JSON number Setting row (GLOBAL).`);
  }
  return value;
}

function toMoneyMinor(text: string | null, variantId: string): Money {
  if (text === null) throw new CurrencyUnpricedError(variantId, DISPLAY_CURRENCY);
  return money(BigInt(text), DISPLAY_CURRENCY);
}

export function createPdpRepository(
  database: Executor = db,
  transit: TransitEstimator = createStaticTransitEstimator(STUDIO_COUNTRY),
): PdpRepository {
  return {
    async getPdpView(
      slug: string,
      variantSlug: string | undefined,
      today: Date,
      destinationCountry: string | null = null,
    ): Promise<PdpView | null> {
      // The candidate isoMonths — current + the horizon lookahead (computed from the
      // INJECTED today in the Asia/Kolkata calendar; the horizon Setting caps how many of
      // these the promise may actually use, and 3 + 1 is the widest legal window).
      const todayDay = istEpochDay(today);
      const monthKeys = [0, 1, 2, 3].map((offset) => {
        const start = startOfMonthOffset(todayDay, offset);
        const { year, month } = civilOf(start);
        return `${String(year)}-${String(month).padStart(2, '0')}`;
      });
      // Drizzle interpolates a JS array as a record tuple; a PG text[] needs ARRAY[...].
      const monthKeysArray = sql`ARRAY[${sql.join(
        monthKeys.map((key) => sql`${key}`),
        sql`, `,
      )}]::text[]`;
      const settingKeysArray = sql`ARRAY[${sql.join(
        PROMISE_SETTING_KEYS.map((key) => sql`${key}`),
        sql`, `,
      )}]::text[]`;

      // ── THE one round trip (AC 9) ─────────────────────────────────────────────────────
      const result = await database.execute(sql`
        WITH p AS (
          SELECT pr.*,
                 e."editionCode"  AS "editionCode",
                 e."editionSize"  AS "editionSize",
                 CASE WHEN pr."editionId" IS NULL THEN NULL ELSE (
                   -- getEditionAvailability's reading, inlined for the single statement
                   -- (canon §8.2 #42 / phase 4d): live member Products not SOLD_ARCHIVED.
                   -- tests/db/pdp-repo.test.ts pins this equal to the port's own answer.
                   SELECT count(*)::int FROM "Product" m
                   WHERE m."editionId" = pr."editionId"
                     AND m."deletedAt" IS NULL
                     AND m."availabilityType" <> 'SOLD_ARCHIVED'
                 ) END AS "editionAvailable"
          FROM "Product" pr
          LEFT JOIN "Edition" e ON e."id" = pr."editionId" AND e."deletedAt" IS NULL
          WHERE pr."slug" = ${slug}
            AND pr."status" = 'PUBLISHED'
            AND pr."deletedAt" IS NULL
            AND EXISTS (
              SELECT 1 FROM "Category" c
              WHERE c."id" = pr."categoryId" AND c."deletedAt" IS NULL
            )
          LIMIT 1
        )
        SELECT
          jsonb_build_object(
            'id', p."id",
            'slug', p."slug",
            'title', p."title",
            'subtitle', p."subtitle",
            'availabilityType', p."availabilityType",
            'leadTimeDays', p."leadTimeDays",
            'leadTimeWhy', p."leadTimeWhy",
            'capacitySlotsPerMonth', p."capacitySlotsPerMonth",
            'releaseDate', p."releaseDate"::text,
            'soldAt', to_char(p."soldAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'batchSize', p."batchSize",
            'editionNumber', p."editionNumber",
            'editionCode', p."editionCode",
            'editionSize', p."editionSize",
            'editionAvailable', p."editionAvailable"
          ) AS "product",
          (
            SELECT jsonb_agg(jsonb_build_object(
              'id', v."id",
              'variantSlug', v."variantSlug",
              'sku', v."sku"::text,
              'title', v."title",
              'position', v."position",
              'isDefault', v."isDefault",
              'optionValuesJson', v."optionValuesJson",
              'weightGrams', v."weightGrams",
              'dimensionsMmJson', v."dimensionsMmJson",
              -- DM-01: bigint minor units cross as TEXT (jsonb numbers are doubles).
              'priceMinor', price."priceMinor"::text,
              'compareAtPriceMinor', price."compareAtPriceMinor"::text,
              'quantity', inv."quantity",
              'reservedQuantity', inv."reservedQuantity",
              'trackInventory', inv."trackInventory",
              'pieceCode', pc."pieceCode"
            ) ORDER BY v."position" ASC, v."id" ASC)
            FROM "ProductVariant" v
            LEFT JOIN LATERAL (
              SELECT vp."priceMinor", vp."compareAtPriceMinor"
              FROM "VariantPrice" vp
              WHERE vp."variantId" = v."id" AND vp."currency" = ${DISPLAY_CURRENCY}
                AND vp."deletedAt" IS NULL
              LIMIT 1
            ) price ON true
            LEFT JOIN LATERAL (
              SELECT i."quantity", i."reservedQuantity", i."trackInventory"
              FROM "InventoryItem" i
              WHERE i."variantId" = v."id" AND i."deletedAt" IS NULL
              LIMIT 1
            ) inv ON true
            LEFT JOIN LATERAL (
              SELECT pce."pieceCode"
              FROM "Piece" pce
              WHERE pce."variantId" = v."id" AND pce."deletedAt" IS NULL
              ORDER BY pce."createdAt" ASC
              LIMIT 1
            ) pc ON true
            WHERE v."productId" = p."id" AND v."deletedAt" IS NULL
          ) AS "variants",
          (
            SELECT jsonb_object_agg(cb."isoMonth", cb."cnt")
            FROM (
              SELECT b."isoMonth", count(*)::int AS "cnt"
              FROM "CapacityBooking" b
              WHERE b."productId" = p."id"
                AND b."releasedAt" IS NULL
                AND b."isoMonth" = ANY(${monthKeysArray})
              GROUP BY b."isoMonth"
            ) cb
          ) AS "openBookingsByMonth",
          (
            SELECT jsonb_object_agg(s."key", s."valueJson")
            FROM "Setting" s
            WHERE s."scope" = 'GLOBAL' AND s."deletedAt" IS NULL
              AND s."key" = ANY(${settingKeysArray})
          ) AS "settings"
        FROM p
      `);

      const row = (result.rows as unknown as PdpRow[])[0];
      if (row === undefined) return null;

      const settings = row.settings ?? {};
      const bufferDays = requireNumberSetting(settings, 'deliveryBufferDays');
      const horizonMonths = requireNumberSetting(settings, 'mtoHorizonMonths');
      const returnWindowDays = requireNumberSetting(settings, 'returnWindowDays');
      const closures = parseClosures(settings['studioClosureDates']);

      // ── Variants → domain (DM-01: Money; DM-07: available = quantity − reserved) ───────
      const variantRows = row.variants ?? [];
      const variants: PdpVariantView[] = variantRows.map((v) => {
        const quantity = v.quantity ?? 0;
        const reservedQuantity = v.reservedQuantity ?? 0;
        return {
          id: v.id,
          variantSlug: v.variantSlug,
          sku: v.sku,
          title: v.title,
          position: v.position,
          isDefault: v.isDefault,
          optionValuesJson: v.optionValuesJson,
          weightGrams: v.weightGrams,
          dimensionsMmJson: v.dimensionsMmJson,
          price: toMoneyMinor(v.priceMinor, v.id),
          compareAtPrice:
            v.compareAtPriceMinor === null ? null : money(BigInt(v.compareAtPriceMinor), DISPLAY_CURRENCY),
          quantity,
          reservedQuantity,
          available: Math.max(0, quantity - reservedQuantity),
          trackInventory: v.trackInventory ?? false,
          pieceCode: v.pieceCode,
          isSelected: false,
        };
      });
      if (variants.length === 0) return null; // DB-impossible for a live Product (0007), total anyway

      // ── Variant resolution (§7-local FR-PDP-014) ────────────────────────────────────────
      // The passed slug wins → else the cheapest AVAILABLE (MADE_TO_ORDER is capacity-gated,
      // so every MTO variant counts as available) → else nothing selected.
      const isMto = row.product.availabilityType === 'MADE_TO_ORDER';
      const byPassedSlug =
        variantSlug === undefined ? undefined : variants.find((v) => v.variantSlug === variantSlug);
      const cheapestAvailable = [...variants]
        .filter((v) => (isMto ? true : v.available > 0))
        .sort((a, b) =>
          a.price.minor < b.price.minor ? -1 : a.price.minor > b.price.minor ? 1 : 0,
        )
        .at(0);
      const selected = byPassedSlug ?? cheapestAvailable ?? null;
      // The projection's stock row when nothing is selectable (e.g. SOLD_ARCHIVED): the
      // default variant. `variants` is non-empty here (checked above), so this always finds
      // one — the extra undefined guard keeps noUncheckedIndexedAccess honest.
      const fallbackVariant = variants.find((v) => v.isDefault) ?? variants[0];
      if (fallbackVariant === undefined) return null;
      const selectedOrDefault = selected ?? fallbackVariant;
      const markedVariants = variants.map((v) =>
        v.id === selected?.id ? { ...v, isSelected: true } : v,
      );

      // ── Capacity (MADE_TO_ORDER): the promised month, from the ledger (§2.3) ────────────
      let capacity: { slotsRemainingThisMonth: number; monthStart: Date } | null = null;
      if (isMto && row.product.capacitySlotsPerMonth !== null) {
        const cap = row.product.capacitySlotsPerMonth;
        const open = row.openBookingsByMonth ?? {};
        const lookahead = Math.min(horizonMonths, monthKeys.length - 1);
        for (let offset = 0; offset <= lookahead; offset += 1) {
          const key = monthKeys[offset] as string;
          const remaining = cap - (open[key] ?? 0);
          if (remaining > 0) {
            // The promised monthStart the badge, the CTA and the promise ALL read (§2.2):
            // today itself while the current month has slots; the first dispatchable day of
            // the promised month when it is a later one.
            const monthStart =
              offset === 0
                ? todayDay
                : firstDispatchableDayOfMonth(
                    civilOf(startOfMonthOffset(todayDay, offset)).year,
                    civilOf(startOfMonthOffset(todayDay, offset)).month,
                    closures,
                  );
            capacity = {
              slotsRemainingThisMonth: remaining,
              monthStart: epochDayToUtcDate(monthStart),
            };
            break;
          }
        }
        if (capacity === null) {
          // §11.5.4's waitlist-only presentation is phase 36's; a guessed date is LT-7's
          // forbidden lie — throw the named error instead (§2.3).
          throw new MtoHorizonExhaustedError(row.product.id, horizonMonths);
        }
      }

      // ── The projection (§2.1) — from the selected (or default) variant's stock row ─────
      const releaseDate =
        row.product.releaseDate === null
          ? null
          : epochDayToUtcDate(isoDateToEpochDay(row.product.releaseDate));
      const soldAt = row.product.soldAt === null ? null : new Date(row.product.soldAt);
      const edition: PdpEditionView | null =
        row.product.editionCode !== null &&
        row.product.editionSize !== null &&
        row.product.editionNumber !== null
          ? {
              editionCode: row.product.editionCode,
              editionSize: row.product.editionSize,
              editionNumber: row.product.editionNumber,
              availableCount: row.product.editionAvailable ?? 0,
            }
          : null;

      const availability = resolveAvailability({
        availabilityType: row.product.availabilityType,
        quantity: isMto ? 0 : selectedOrDefault.quantity,
        reservedQuantity: isMto ? 0 : selectedOrDefault.reservedQuantity,
        batchSize: row.product.batchSize,
        edition:
          edition === null
            ? null
            : {
                editionSize: edition.editionSize,
                editionNumber: edition.editionNumber,
                availableCount: edition.availableCount,
              },
        capacity,
        releaseDate,
        soldAt,
        today,
      });

      // ── The promise (§2.2) — destination resolved by the caller (9b), port-estimated ────
      let transitRead: TransitRange | 'UNAVAILABLE' | null = null;
      if (destinationCountry !== null && destinationCountry !== '') {
        try {
          transitRead = transit.estimateTransit(destinationCountry);
        } catch {
          transitRead = 'UNAVAILABLE'; // §7.6.2 DEGRADED — the estimator itself failed
        }
      }
      const deliveryPromise = composeDeliveryPromise({
        availabilityType: row.product.availabilityType,
        leadTimeDays: row.product.leadTimeDays,
        leadTimeWhy: row.product.leadTimeWhy,
        releaseDate,
        capacity: capacity === null ? null : { monthStart: capacity.monthStart },
        isPurchasable: availability.isPurchasable,
        today,
        closures,
        bufferDays,
        transit: transitRead,
      });

      return {
        product: {
          id: row.product.id,
          slug: row.product.slug,
          title: row.product.title,
          subtitle: row.product.subtitle,
          availabilityType: row.product.availabilityType,
          leadTimeDays: row.product.leadTimeDays,
          leadTimeWhy: row.product.leadTimeWhy,
          capacitySlotsPerMonth: row.product.capacitySlotsPerMonth,
          releaseDate: row.product.releaseDate,
          soldAt,
          batchSize: row.product.batchSize,
        },
        variants: markedVariants,
        selectedVariant: markedVariants.find((v) => v.isSelected) ?? null,
        edition,
        pieceCode: selectedOrDefault.pieceCode,
        availability,
        deliveryPromise,
        returnWindowDays,
      };
    },
  };
}

/** The default instance on the pooled client with the static transit table (phase 9a). */
export const pdpRepository: PdpRepository = createPdpRepository();
