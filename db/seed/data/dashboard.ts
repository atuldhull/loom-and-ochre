import { sql } from 'drizzle-orm';

import type { Tx } from '../../human-codes';
import { commissionRequest, enquiryMessage } from '../../schema/engagement';
import { order, orderLine } from '../../schema/orders';
import { payment } from '../../schema/payments';
import { seedToday } from '../clock';
import { seedHumanCode, seedPrefix } from '../human-codes';
import { seedId } from '../ids';
import { defaultVariant, SEED_PRODUCTS, seedProductId, seedVariantId } from './products';
import { SOLD_PRODUCT_SLUG } from './orders';

/**
 * The Today-dashboard fixtures — phase 34b §2.5. Added to the EXISTING seed (never a second seed
 * file's engine): idempotent, re-runnable, deterministic ids (NFR-OPS-006). These are the work
 * items FR-ADMIN-032 names, plus the fixtures the acceptance criteria need and cannot fabricate.
 *
 * All orders are GUESTS (`customerId = null`) so the one seeded Customer (Sneha) and her derived
 * rollups are untouched (seed-order-snapshot asserts them). The OrderLine's `variantId` is the
 * SOLD product's default variant — reporting-only (DM-02), so any valid variant serves; the
 * `availabilityTypeSnapshot` is a FROZEN LITERAL on the line, independent of that variant's live
 * type.
 *
 * What this plants, and why (§2.5):
 *   - 3 `IN_PRODUCTION` orders with a MADE_TO_ORDER line and `queuePosition` 1–3, ONE past its
 *     `promisedShipDate` (the studio queue + the overdue flag, FR-ADMIN-032 / AC-9);
 *   - 2 `READY_TO_SHIP` orders (DASH-05 "to pack" = 2 against the base seed);
 *   - 4 `CONFIRMED` orders (a `CONFIRMED` order is NOT "to pack" — DASH-05 must ignore all four);
 *   - 1 unresolved `CHARGEBACK` Payment (DASH-09 — chargebacks always sort first);
 *   - 2 captured USD Payments, one with `fxRate` set and one with `fxRate IS NULL` (the §2.3
 *     money rule — one converts once at the boundary, the other is excluded and counted);
 *   - 1 `SUBMITTED` CommissionRequest from a Guest with NO Customer row (row 4 + DASH-07);
 *   - 3 unanswered enquiry threads, one of them that Guest's (DASH-07 / AC-8 ⇒ Enquiries badge 3).
 */

const MS_PER_DAY = 86_400_000;
const isoDate = (value: Date): string => value.toISOString().slice(0, 10);

// The sold product's default variant — a valid, reporting-only `OrderLine.variantId` (DM-02).
const SOLD_FIXTURE = SEED_PRODUCTS.find((row) => row.slug === SOLD_PRODUCT_SLUG);
if (SOLD_FIXTURE === undefined) {
  throw new Error(`seed dashboard: ${SOLD_PRODUCT_SLUG} is no longer a seeded product`);
}
const LINE_VARIANT_ID = seedVariantId(SOLD_PRODUCT_SLUG, defaultVariant(SOLD_FIXTURE).variantSlug);

const ADDRESS_SNAPSHOT = {
  name: 'A Guest',
  line1: '1 Studio Lane',
  city: 'Bengaluru',
  stateOrProvince: 'Karnataka',
  postalCode: '560003',
  countryCode: 'IN',
} as const;

type OrderStatusValue = 'IN_PRODUCTION' | 'READY_TO_SHIP' | 'CONFIRMED';
type AvailabilitySnapshot = 'MADE_TO_ORDER' | 'LIMITED_STOCK';

type DashboardOrderSpec = {
  readonly key: string;
  readonly n: number; // positional orderNumber n (10001 is the base-seed order)
  readonly status: OrderStatusValue;
  readonly fulfillmentStatus: 'IN_PRODUCTION' | 'READY' | 'UNFULFILLED';
  readonly availabilitySnapshot: AvailabilitySnapshot;
  readonly queuePosition: number | null;
  /** Days from today the piece is promised to ship; negative ⇒ overdue. `null` ⇒ no promise. */
  readonly shipOffsetDays: number | null;
};

/** The nine orders, in a stable order so their positional `orderNumber`s never drift. */
export const DASHBOARD_ORDER_SPECS: readonly DashboardOrderSpec[] = [
  // 3 IN_PRODUCTION, MADE_TO_ORDER, queue 1–3; the first is overdue.
  { key: 'in-prod-overdue', n: 10002, status: 'IN_PRODUCTION', fulfillmentStatus: 'IN_PRODUCTION', availabilitySnapshot: 'MADE_TO_ORDER', queuePosition: 1, shipOffsetDays: -5 },
  { key: 'in-prod-2', n: 10003, status: 'IN_PRODUCTION', fulfillmentStatus: 'IN_PRODUCTION', availabilitySnapshot: 'MADE_TO_ORDER', queuePosition: 2, shipOffsetDays: 5 },
  { key: 'in-prod-3', n: 10004, status: 'IN_PRODUCTION', fulfillmentStatus: 'IN_PRODUCTION', availabilitySnapshot: 'MADE_TO_ORDER', queuePosition: 3, shipOffsetDays: 10 },
  // 2 READY_TO_SHIP — DASH-05 "to pack".
  { key: 'to-pack-1', n: 10005, status: 'READY_TO_SHIP', fulfillmentStatus: 'READY', availabilitySnapshot: 'LIMITED_STOCK', queuePosition: null, shipOffsetDays: 2 },
  { key: 'to-pack-2', n: 10006, status: 'READY_TO_SHIP', fulfillmentStatus: 'READY', availabilitySnapshot: 'LIMITED_STOCK', queuePosition: null, shipOffsetDays: 2 },
  // 4 CONFIRMED — NOT "to pack" (DASH-05 must ignore all four).
  { key: 'confirmed-1', n: 10007, status: 'CONFIRMED', fulfillmentStatus: 'UNFULFILLED', availabilitySnapshot: 'LIMITED_STOCK', queuePosition: null, shipOffsetDays: 14 },
  { key: 'confirmed-2', n: 10008, status: 'CONFIRMED', fulfillmentStatus: 'UNFULFILLED', availabilitySnapshot: 'LIMITED_STOCK', queuePosition: null, shipOffsetDays: 14 },
  { key: 'confirmed-3', n: 10009, status: 'CONFIRMED', fulfillmentStatus: 'UNFULFILLED', availabilitySnapshot: 'LIMITED_STOCK', queuePosition: null, shipOffsetDays: 14 },
  { key: 'confirmed-4', n: 10010, status: 'CONFIRMED', fulfillmentStatus: 'UNFULFILLED', availabilitySnapshot: 'LIMITED_STOCK', queuePosition: null, shipOffsetDays: 14 },
];

const dashboardOrderId = (key: string): string => seedId('dashboard-order', key);
const dashboardOrderLineId = (key: string): string => seedId('dashboard-order-line', key);
export const seedDashboardCommissionId = (): string => seedId('dashboard-commission', 'guest');

/** The Guest who submitted a commission and three of the enquiries — deliberately NO Customer row. */
export const DASHBOARD_GUEST_EMAIL = 'guest-commission@example.test';

async function seedDashboardOrders(tx: Tx, prefix: string, today: Date): Promise<void> {
  for (const spec of DASHBOARD_ORDER_SPECS) {
    const orderId = dashboardOrderId(spec.key);
    const promisedShipDate =
      spec.shipOffsetDays === null ? null : isoDate(new Date(today.getTime() + spec.shipOffsetDays * MS_PER_DAY));

    await tx
      .insert(order)
      .values({
        id: orderId,
        orderNumber: seedHumanCode(prefix, 'ORDER', spec.n),
        customerId: null, // Guest — never blocked, never nagged
        email: `${spec.key}@example.test`,
        status: spec.status,
        paymentStatus: 'PAID',
        fulfillmentStatus: spec.fulfillmentStatus,
        currency: 'INR',
        subtotalMinor: 100000n,
        shippingMinor: 0n,
        taxMinor: 0n,
        discountMinor: 0n,
        totalMinor: 100000n,
        taxBreakdownJson: {},
        billingAddressSnapshotJson: ADDRESS_SNAPSHOT,
        shippingAddressSnapshotJson: ADDRESS_SNAPSHOT,
        isGift: false,
        promisedShipDate,
        queuePosition: spec.queuePosition,
        channel: 'WEB',
        placedAt: today,
      })
      .onConflictDoUpdate({
        target: order.id,
        set: {
          orderNumber: sql`excluded."orderNumber"`,
          status: sql`excluded."status"`,
          paymentStatus: sql`excluded."paymentStatus"`,
          fulfillmentStatus: sql`excluded."fulfillmentStatus"`,
          promisedShipDate: sql`excluded."promisedShipDate"`,
          queuePosition: sql`excluded."queuePosition"`,
          placedAt: sql`excluded."placedAt"`,
        },
      });

    await tx
      .insert(orderLine)
      .values({
        id: dashboardOrderLineId(spec.key),
        orderId,
        variantId: LINE_VARIANT_ID,
        pieceId: null,
        titleSnapshot: `Dashboard fixture — ${spec.key}`,
        skuSnapshot: `DASH-${spec.n}`,
        productSlugSnapshot: SOLD_PRODUCT_SLUG,
        mediaUrlSnapshot: `loom-and-ochre/seed/dashboard/${spec.key}`,
        unitPriceMinor: 100000n,
        currency: 'INR',
        taxRatePct: '0',
        taxAmountMinor: 0n,
        availabilityTypeSnapshot: spec.availabilitySnapshot,
        leadTimeDaysSnapshot: 14,
        hsCodeSnapshot: '97011090',
        countryOfOriginSnapshot: 'IN',
        quantity: 1,
        fulfillmentStatus: spec.fulfillmentStatus,
        isFinalSale: false,
      })
      .onConflictDoUpdate({
        target: orderLine.id,
        set: {
          availabilityTypeSnapshot: sql`excluded."availabilityTypeSnapshot"`,
          fulfillmentStatus: sql`excluded."fulfillmentStatus"`,
        },
      });
  }
}

type DashboardPaymentSpec = {
  readonly key: string;
  readonly orderKey: string;
  readonly status: 'CHARGEBACK' | 'PAID';
  readonly currency: string;
  readonly amountMinor: bigint;
  readonly fxRate: string | null;
  readonly capturedOffsetDays: number | null;
  readonly gateway: 'RAZORPAY' | 'STRIPE';
};

/** One unresolved chargeback, and the two USD captures the money rule (§2.3) turns on. */
export const DASHBOARD_PAYMENT_SPECS: readonly DashboardPaymentSpec[] = [
  { key: 'chargeback', orderKey: 'confirmed-1', status: 'CHARGEBACK', currency: 'INR', amountMinor: 100000n, fxRate: null, capturedOffsetDays: -10, gateway: 'RAZORPAY' },
  { key: 'usd-with-rate', orderKey: 'to-pack-1', status: 'PAID', currency: 'USD', amountMinor: 12000n, fxRate: '83.50000000', capturedOffsetDays: 0, gateway: 'STRIPE' },
  { key: 'usd-null-rate', orderKey: 'to-pack-2', status: 'PAID', currency: 'USD', amountMinor: 9000n, fxRate: null, capturedOffsetDays: 0, gateway: 'STRIPE' },
];

async function seedDashboardPayments(tx: Tx, today: Date): Promise<void> {
  for (const spec of DASHBOARD_PAYMENT_SPECS) {
    const capturedAt =
      spec.capturedOffsetDays === null ? null : new Date(today.getTime() + spec.capturedOffsetDays * MS_PER_DAY);
    await tx
      .insert(payment)
      .values({
        id: seedId('dashboard-payment', spec.key),
        orderId: dashboardOrderId(spec.orderKey),
        gateway: spec.gateway,
        gatewayIntentId: `seed-dash-${spec.key}`,
        gatewayPaymentId: null,
        kind: 'FULL',
        method: spec.gateway === 'STRIPE' ? 'CARD' : 'UPI',
        amountMinor: spec.amountMinor,
        currency: spec.currency,
        status: spec.status,
        fxRate: spec.fxRate,
        settlementCurrency: spec.currency === 'INR' ? 'INR' : spec.currency,
        idempotencyKey: `seed-dash-${spec.key}`,
        capturedAt,
      })
      .onConflictDoUpdate({
        target: payment.id,
        set: {
          status: sql`excluded."status"`,
          fxRate: sql`excluded."fxRate"`,
          capturedAt: sql`excluded."capturedAt"`,
        },
      });
  }
}

async function seedDashboardCommission(tx: Tx, prefix: string): Promise<void> {
  await tx
    .insert(commissionRequest)
    .values({
      id: seedDashboardCommissionId(),
      commissionRef: seedHumanCode(prefix, 'COMMISSION', 1),
      customerId: null, // a Guest asked — no Customer row (row 4 + DASH-07 / AC-8)
      email: DASHBOARD_GUEST_EMAIL,
      status: 'SUBMITTED',
      revisionsIncluded: 2,
      revisionsRemaining: 2,
      isFinalSale: true,
    })
    .onConflictDoUpdate({
      target: commissionRequest.id,
      set: { status: sql`excluded."status"` },
    });
}

type DashboardThreadSpec = {
  readonly key: string;
  readonly threadType: 'COMMISSION' | 'TRADE' | 'SUPPORT';
  readonly threadId: string;
  readonly senderEmail: string;
  readonly productId: string | null;
  readonly body: string;
};

async function seedDashboardEnquiries(tx: Tx, today: Date): Promise<void> {
  const threads: readonly DashboardThreadSpec[] = [
    {
      key: 'commission-guest',
      threadType: 'COMMISSION',
      threadId: seedDashboardCommissionId(),
      senderEmail: DASHBOARD_GUEST_EMAIL,
      productId: null,
      body: 'Could you make something like this for my hallway?',
    },
    {
      key: 'trade',
      threadType: 'TRADE',
      threadId: seedId('dashboard-thread', 'trade'),
      senderEmail: 'studio-buyer@example.test',
      productId: null,
      body: 'We are an interior studio — do you offer trade pricing?',
    },
    {
      key: 'support-product-question',
      threadType: 'SUPPORT',
      threadId: seedId('dashboard-thread', 'support'),
      senderEmail: 'meera@example.test',
      productId: seedProductId(SOLD_PRODUCT_SLUG),
      body: 'Is this piece still available, and can it ship gift-wrapped?',
    },
  ];

  for (const thread of threads) {
    await tx
      .insert(enquiryMessage)
      .values({
        id: seedId('dashboard-enquiry', thread.key),
        threadType: thread.threadType,
        threadId: thread.threadId,
        direction: 'INBOUND', // newest message inbound ⇒ unanswered (DASH-07)
        authorType: 'CUSTOMER',
        bodyText: thread.body,
        sentAt: today,
        senderEmail: thread.senderEmail,
        productId: thread.productId,
      })
      .onConflictDoUpdate({
        target: enquiryMessage.id,
        set: { direction: sql`excluded."direction"`, bodyText: sql`excluded."bodyText"` },
      });
  }
}

/** Plant (or re-affirm) every dashboard fixture inside the caller's ONE seed transaction. */
export async function seedDashboardFixtures(tx: Tx): Promise<void> {
  const prefix = await seedPrefix(tx);
  const today = seedToday();
  await seedDashboardOrders(tx, prefix, today);
  await seedDashboardPayments(tx, today);
  await seedDashboardCommission(tx, prefix);
  await seedDashboardEnquiries(tx, today);
}
