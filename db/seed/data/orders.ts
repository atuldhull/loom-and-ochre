import { add, money, subtract, zero } from '@repo/core';
import { eq, sql } from 'drizzle-orm';

import type { Tx } from '../../human-codes';
import { piece } from '../../schema/catalogue';
import { customer } from '../../schema/customer';
import { coa } from '../../schema/fulfilment';
import { order, orderLine } from '../../schema/orders';
import { seedToday } from '../clock';
import { seedHumanCode, seedPrefix } from '../human-codes';
import { seedId } from '../ids';
import { SEED_CUSTOMER, seedCustomerId } from './customer';
import { seedCoaId, seedPieceId } from './pieces';
import { defaultVariant, SEED_PRODUCTS, seedVariantId } from './products';

/**
 * The one Order graph — phase 06d §2.2–§2.5: LO-10001, DELIVERED / PAID / DELIVERED, one
 * OrderLine carrying all twelve DM-02 snapshot fields, and the NN-04 round-trip
 * (`Piece.soldOrderLineId` → the OrderLine, in the same transaction).
 *
 * The sold fixture is `raja-salhesh-in-procession` (Piece LO-P-0012) — one of 06b's five
 * SOLD_ARCHIVED paintings. The other four keep `soldOrderLineId = null`: they were sold
 * before the site existed, which is the honest state, and the NN-04 guard is a partial
 * unique over non-null values, so null is legal forever (phase 06d §2.4).
 *
 * NOT a payment model (§2.6): no Payment, no Refund, no Shipment, no Cart, no Reservation —
 * hosted checkout (AMENDMENT-01) lands in phases 23–25. This Order exists to prove the
 * DM-02 snapshot columns and the NN-04 round-trip, nothing more.
 */

/** The SOLD_ARCHIVED fixture this Order sold. Its Piece is LO-P-0012 (06b, positional). */
export const SOLD_PRODUCT_SLUG = 'raja-salhesh-in-procession';

const ORDER_KEY = `${SEED_CUSTOMER.key}:${SOLD_PRODUCT_SLUG}`;

export const seedOrderId = (): string => seedId('order', ORDER_KEY);
export const seedOrderLineId = (): string => seedId('order-line', `${ORDER_KEY}:1`);

/**
 * The positional n behind LO-10001. `formatHumanCode` prints ORDER codes unpadded from the
 * raw n and `order_number_seq` STARTS at 10001 (migration 0009), so the first order's n IS
 * 10001 — the phase file's `seedHumanCode(prefix, 'ORDER', 1)` would mint `LO-1`, which no
 * sequence would ever produce. Flagged in the phase report; the tree wins.
 */
export const ORDER_NUMBER_N = 10001;

/**
 * The twelve DM-02 snapshot fields, frozen at what they were WHEN BOUGHT — deliberately
 * literals, never derived from data/products.ts at seed time: repricing or re-archiving the
 * live fixture tomorrow must not alter what Sneha bought yesterday (DM-02 — an Order never
 * joins to a live Product to render itself). `availabilityTypeSnapshot` is ONE_OF_A_KIND
 * — what the painting was at purchase — while the live Product now reads SOLD_ARCHIVED;
 * that gap is the entire point.
 */
export const ORDER_LINE_SNAPSHOTS = {
  titleSnapshot: 'Raja Salhesh in Procession',
  skuSnapshot: 'MM-FIG-004',
  productSlugSnapshot: SOLD_PRODUCT_SLUG,
  // The HERO Media's cloudinaryPublicId as 06c planted it (the seed's Media are placeholder
  // public ids, so the snapshot freezes the same reference a real sale would).
  mediaUrlSnapshot: `loom-and-ochre/seed/${SOLD_PRODUCT_SLUG}/hero`,
  unitPriceMinor: 2600000n, // DM-01: bigint minor units — what it sold for
  currency: 'INR',
  // numeric(5,2) — a RATE, not money (12% GST, HSN 9701 hand-paintings). Written as the
  // integer string; Postgres stores and returns 12.00.
  taxRatePct: '12',
  taxAmountMinor: 312000n, // 12% of 2600000, exact — no rounding exists on this line
  availabilityTypeSnapshot: 'ONE_OF_A_KIND',
  leadTimeDaysSnapshot: 3,
  hsCodeSnapshot: '97011090',
  countryOfOriginSnapshot: 'IN',
} as const;

/**
 * The Order's money, composed inside core/money (canon §6.1 — arithmetic happens only
 * inside the Money type; no float, no Number(), no .toFixed anywhere on this path).
 */
const SUBTOTAL = money(ORDER_LINE_SNAPSHOTS.unitPriceMinor, 'INR'); // one line, quantity 1
const TAX = money(ORDER_LINE_SNAPSHOTS.taxAmountMinor, 'INR');
const SHIPPING = zero('INR'); // delivery was included in the price for this sale
const DISCOUNT = zero('INR');
const TOTAL = subtract(add(add(SUBTOTAL, SHIPPING), TAX), DISCOUNT); // 2912000n = ₹29,120.00

/** Exported for verify.ts and the seed tests — the same bigints the seed wrote. */
export const ORDER_MONEY = {
  subtotalMinor: SUBTOTAL.minor,
  shippingMinor: SHIPPING.minor,
  taxMinor: TAX.minor,
  discountMinor: DISCOUNT.minor,
  totalMinor: TOTAL.minor,
} as const;

/**
 * A real Indian address (phase 06d §2.2), snapshotted into BOTH jsonb columns (DM-02 —
 * editing an Address later never rewrites this Order). Minor amounts never appear here;
 * the shape mirrors canon #24's Address fields.
 */
const ADDRESS_SNAPSHOT = {
  name: 'Sneha Rao',
  line1: '14, 4th Cross, Margosa Road',
  line2: 'Malleshwaram',
  city: 'Bengaluru',
  stateOrProvince: 'Karnataka',
  postalCode: '560003',
  countryCode: 'IN',
  phone: '+91 98450 12345',
} as const;

/**
 * The stored GST record (canon #14 `taxBreakdownJson`; the CGST/SGST-vs-IGST split follows
 * place of supply — inter-state to Karnataka here, so IGST). Minor amounts are strings:
 * jsonb cannot carry a bigint, and a bare JSON number is not how money travels (DM-01).
 * OQ-02(b) (GST-inclusive vs -exclusive DISPLAY) stays open — the STORED tax is unaffected
 * by it (PRD §24 R-5); this record answers no part of that question.
 */
const TAX_BREAKDOWN = {
  type: 'IGST',
  hsCode: ORDER_LINE_SNAPSHOTS.hsCodeSnapshot,
  ratePct: 12,
  taxableValueMinor: SUBTOTAL.minor.toString(),
  igstMinor: TAX.minor.toString(),
} as const;

const MS_PER_DAY = 86_400_000;

/** `timestamptz` → the `date` columns' 'YYYY-MM-DD' (UTC — seedToday() is start-of-day UTC). */
const isoDate = (value: Date): string => value.toISOString().slice(0, 10);

/**
 * Plant (or re-affirm) the Order, its OrderLine, the NN-04 round-trip and the derived
 * customer rollups — all inside the caller's ONE seed transaction.
 */
export async function seedOrders(tx: Tx): Promise<void> {
  const prefix = await seedPrefix(tx);

  const fixture = SEED_PRODUCTS.find((row) => row.slug === SOLD_PRODUCT_SLUG);
  if (fixture === undefined || fixture.soldDaysAgo === null) {
    throw new Error(`seed order: ${SOLD_PRODUCT_SLUG} is no longer a sold fixture in products.ts`);
  }

  // The sale happened when products.ts says the painting sold — one shared story, derived
  // from seedToday() (the seed's only clock) exactly as Product.soldAt is.
  const placedAt = new Date(seedToday().getTime() - fixture.soldDaysAgo * MS_PER_DAY);
  // The promises as they were made at purchase (NN-05: a date, never a speed) — computed
  // from the SNAPSHOTTED lead time, not from the live fixture.
  const promisedShipDate = new Date(
    placedAt.getTime() + ORDER_LINE_SNAPSHOTS.leadTimeDaysSnapshot * MS_PER_DAY,
  );
  const promisedDeliveryFrom = new Date(promisedShipDate.getTime() + 2 * MS_PER_DAY);
  const promisedDeliveryTo = new Date(promisedShipDate.getTime() + 7 * MS_PER_DAY);

  await tx
    .insert(order)
    .values({
      id: seedOrderId(),
      orderNumber: seedHumanCode(prefix, 'ORDER', ORDER_NUMBER_N), // LO-10001 — positional, never nextHumanCode
      customerId: seedCustomerId(),
      email: SEED_CUSTOMER.email,
      // The three axes are independent (_context.md §4): the order ran its whole course.
      status: 'DELIVERED',
      paymentStatus: 'PAID',
      fulfillmentStatus: 'DELIVERED',
      currency: 'INR',
      subtotalMinor: ORDER_MONEY.subtotalMinor,
      shippingMinor: ORDER_MONEY.shippingMinor,
      taxMinor: ORDER_MONEY.taxMinor,
      discountMinor: ORDER_MONEY.discountMinor,
      totalMinor: ORDER_MONEY.totalMinor,
      taxBreakdownJson: TAX_BREAKDOWN,
      gstin: null,
      placeOfSupply: 'Karnataka',
      billingAddressSnapshotJson: ADDRESS_SNAPSHOT,
      shippingAddressSnapshotJson: ADDRESS_SNAPSHOT,
      isGift: false,
      giftNoteId: null,
      orderNote: null,
      promisedShipDate: isoDate(promisedShipDate),
      promisedDeliveryFrom: isoDate(promisedDeliveryFrom),
      promisedDeliveryTo: isoDate(promisedDeliveryTo),
      queuePosition: null,
      holdReason: null,
      cancellationReason: null,
      commissionRequestId: null,
      channel: 'WEB',
      placedAt,
      completedAt: null, // DELIVERED, not COMPLETED — completedAt belongs to that transition
    })
    .onConflictDoUpdate({
      target: order.id,
      set: {
        orderNumber: sql`excluded."orderNumber"`,
        customerId: sql`excluded."customerId"`,
        email: sql`excluded."email"`,
        status: sql`excluded."status"`,
        paymentStatus: sql`excluded."paymentStatus"`,
        fulfillmentStatus: sql`excluded."fulfillmentStatus"`,
        currency: sql`excluded."currency"`,
        subtotalMinor: sql`excluded."subtotalMinor"`,
        shippingMinor: sql`excluded."shippingMinor"`,
        taxMinor: sql`excluded."taxMinor"`,
        discountMinor: sql`excluded."discountMinor"`,
        totalMinor: sql`excluded."totalMinor"`,
        taxBreakdownJson: sql`excluded."taxBreakdownJson"`,
        gstin: sql`excluded."gstin"`,
        placeOfSupply: sql`excluded."placeOfSupply"`,
        billingAddressSnapshotJson: sql`excluded."billingAddressSnapshotJson"`,
        shippingAddressSnapshotJson: sql`excluded."shippingAddressSnapshotJson"`,
        isGift: sql`excluded."isGift"`,
        giftNoteId: sql`excluded."giftNoteId"`,
        orderNote: sql`excluded."orderNote"`,
        promisedShipDate: sql`excluded."promisedShipDate"`,
        promisedDeliveryFrom: sql`excluded."promisedDeliveryFrom"`,
        promisedDeliveryTo: sql`excluded."promisedDeliveryTo"`,
        queuePosition: sql`excluded."queuePosition"`,
        holdReason: sql`excluded."holdReason"`,
        cancellationReason: sql`excluded."cancellationReason"`,
        commissionRequestId: sql`excluded."commissionRequestId"`,
        channel: sql`excluded."channel"`,
        placedAt: sql`excluded."placedAt"`,
        completedAt: sql`excluded."completedAt"`,
      },
    });

  await tx
    .insert(orderLine)
    .values({
      id: seedOrderLineId(),
      orderId: seedOrderId(),
      variantId: seedVariantId(SOLD_PRODUCT_SLUG, defaultVariant(fixture).variantSlug), // reporting-only FK
      pieceId: seedPieceId(SOLD_PRODUCT_SLUG),
      ...ORDER_LINE_SNAPSHOTS,
      quantity: 1,
      fulfillmentStatus: 'DELIVERED',
      personalisationText: null, // [BLOCKED: OQ-12]
      isFinalSale: false, // neither a Commission nor personalised (canon #15)
      // isVoided is deliberately NOT written: the DB default is false and the phase-25
      // trigger is the only writer application code may ever rely on (DM-07a).
    })
    .onConflictDoUpdate({
      target: orderLine.id,
      set: {
        orderId: sql`excluded."orderId"`,
        variantId: sql`excluded."variantId"`,
        pieceId: sql`excluded."pieceId"`,
        titleSnapshot: sql`excluded."titleSnapshot"`,
        skuSnapshot: sql`excluded."skuSnapshot"`,
        productSlugSnapshot: sql`excluded."productSlugSnapshot"`,
        mediaUrlSnapshot: sql`excluded."mediaUrlSnapshot"`,
        unitPriceMinor: sql`excluded."unitPriceMinor"`,
        currency: sql`excluded."currency"`,
        taxRatePct: sql`excluded."taxRatePct"`,
        taxAmountMinor: sql`excluded."taxAmountMinor"`,
        availabilityTypeSnapshot: sql`excluded."availabilityTypeSnapshot"`,
        leadTimeDaysSnapshot: sql`excluded."leadTimeDaysSnapshot"`,
        hsCodeSnapshot: sql`excluded."hsCodeSnapshot"`,
        countryOfOriginSnapshot: sql`excluded."countryOfOriginSnapshot"`,
        quantity: sql`excluded."quantity"`,
        fulfillmentStatus: sql`excluded."fulfillmentStatus"`,
        personalisationText: sql`excluded."personalisationText"`,
        isFinalSale: sql`excluded."isFinalSale"`,
        // isVoided is never touched (DM-07a — the trigger is the only writer).
      },
    });

  // NN-04 Guard 2 (DM-07b): the Piece is claimed inside the SAME transaction that writes
  // the OrderLine — the seed satisfies the rule the placement flow (phase 24) will live by.
  // pieces.ts's upsert never re-affirms soldOrderLineId, so this write survives a re-seed.
  await tx
    .update(piece)
    .set({ soldOrderLineId: seedOrderLineId() })
    .where(eq(piece.id, seedPieceId(SOLD_PRODUCT_SLUG)));

  // The sold Piece's COA now records which Order the certificate accompanied — pieces.ts
  // left `orderId: null // the sale is 06d's`, and this is that sale. The other provenance
  // fields (issuedAt, signedBy, pdfAssetId) stay null: the owner's to record (06b posture).
  await tx
    .update(coa)
    .set({ orderId: seedOrderId() })
    .where(eq(coa.id, seedCoaId(SOLD_PRODUCT_SLUG)));

  // The derived customer rollups, re-derived from the one Order (JOB-16's job at runtime).
  await tx
    .update(customer)
    .set({ lifetimeValueMinor: TOTAL.minor, lastOrderAt: placedAt })
    .where(eq(customer.id, seedCustomerId()));
}
