import { sql, type SQL } from 'drizzle-orm';

import type { db } from '../client';

/**
 * db/repositories/console-dashboard — the ONE server-computed dashboard (phase 34b §2.2; PRD
 * §10.4 the `DASH-nn` metrics, §5.2.3 the eight "Needs you now" rows, ADM-022/024/120/124/125).
 *
 * WHY `db/repositories/` AND NOT `db/repos/`: `db/repositories/` is what is on disk and has been
 * since phase 5 (see `audit.ts`'s header). There is one repository tree; this file joins it.
 *
 * THE ONE RULE (ADM-022 / ADM-120): every number the Console will ever show is produced HERE,
 * once. A row's WHERE clause is written exactly ONCE — `toPackWhere()`, `lateWhere()`, … — and
 * BOTH the `COUNT(*)` and the row-set list are built from it, so "the number she taps and the
 * list she lands on" cannot disagree, structurally rather than by hope. Phase 37's `/orders` list
 * imports these predicates; it does not re-derive them.
 *
 * Raw, readable SQL. Every identifier is double-quoted PascalCase/camelCase; the driver returns
 * `int8`/`bigint` columns as strings, so every money column is read `::text` and lifted to a
 * `bigint` with `BigInt(...)` — NEVER `Number(...)`, NEVER `parseFloat(...)`, NEVER a float, not
 * even transiently (DM-01, ADM-015).
 *
 * EVERY FUNCTION TAKES THE CALLER'S EXECUTOR (a pool client or a test's transaction) AS ITS FIRST
 * ARGUMENT AND NONE OF THEM OPENS ITS OWN. Each row's loader is EXPORTED SEPARATELY so a test can
 * make exactly one of them throw without touching the others (34c's AC-7, the degraded-metric
 * seam — a metric that cannot be read renders `—`, ADM-124, never a crashed page).
 *
 * Repositories return DOMAIN OBJECTS, never ORM rows (canon §8).
 */

/** A pooled drizzle client, or a test's transaction — anything that can `execute`. */
export type DashboardExecutor = Pick<typeof db, 'execute'>;

// ── IST day boundaries (Asia/Kolkata) ───────────────────────────────────────────────────────
// Every DASH-nn date boundary is IST (§10.4). IST is UTC+05:30 with no DST, so a fixed offset
// is exact and boring — no timezone library on the request path.

const IST_OFFSET_MS = 19_800_000; // 5h30m
const DAY_MS = 86_400_000;

/** The UTC instant at which the IST day containing `now` began. */
export function istDayStart(now: Date): Date {
  const shifted = now.getTime() + IST_OFFSET_MS;
  const startOfShiftedDay = shifted - (((shifted % DAY_MS) + DAY_MS) % DAY_MS);
  return new Date(startOfShiftedDay - IST_OFFSET_MS);
}

/** The IST calendar date ('YYYY-MM-DD') of `now`, for `date`-typed column comparisons. */
export function istDateString(now: Date): string {
  return new Date(istDayStart(now).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** The UTC instant at which the IST month containing `now` began. */
function istMonthStart(now: Date): Date {
  const dayStart = istDayStart(now);
  const istDate = new Date(dayStart.getTime() + IST_OFFSET_MS);
  const firstOfMonth = Date.UTC(istDate.getUTCFullYear(), istDate.getUTCMonth(), 1);
  return new Date(firstOfMonth - IST_OFFSET_MS);
}

// ── The money rule (DM-01) — INR-equivalent at each Payment's captured-time fxRate ───────────
// §2.3: sum per currency separately, convert each non-INR bucket ONCE using THAT Payment's
// persisted `fxRate`, with bigint arithmetic and a single documented rounding at the boundary —
// no float, ever. A non-INR Payment whose `fxRate IS NULL` is NEITHER treated as INR NOR dropped
// silently: it is excluded from the sum and COUNTED, so the card can say "1 payment is not
// converted yet." (ADM-124: `—` is not `₹0`).

const FX_DENOM = 100_000_000n; // numeric(18,8) — the fractional part has 8 digits

/**
 * Parse a `numeric(18,8)` string ("83.50000000", "83") into an integer numerator over 10^8 —
 * with no float. Returns `null` for a malformed or negative rate (never trusted, DM-01).
 */
export function parseFxRateScaled(raw: string): bigint | null {
  if (!/^\d+(\.\d+)?$/.test(raw)) return null;
  const parts = raw.split('.');
  const intPart = parts[0] ?? '0';
  const fracEightDigits = ((parts[1] ?? '') + '00000000').slice(0, 8);
  return BigInt(intPart) * FX_DENOM + BigInt(fracEightDigits);
}

/**
 * `foreignMinor × fxRate`, rounded ONCE (half-up) at the boundary, as INR minor units. INR and
 * every presentment currency (USD/GBP/EUR) share exponent 2, so multiplying minor units by the
 * major-per-major rate lands directly in the target minor unit — no exponent shuffle (DM-01).
 */
export function convertToInrMinor(foreignMinor: bigint, fxScaled: bigint): bigint {
  const scaledProduct = foreignMinor * fxScaled; // scaled by 10^8
  return (scaledProduct + FX_DENOM / 2n) / FX_DENOM; // one documented rounding, bigint only
}

/** One captured/refunded money row, as read from the DB (money as text — lifted to bigint here). */
export type MoneyRow = { readonly amountMinor: string; readonly currency: string; readonly fxRate: string | null };

/** The INR-equivalent sum of a set of money rows, plus how many were left unconverted (null fx). */
export type ConvertedSum = { readonly inrMinor: bigint; readonly notConvertedCount: number };

/** Sum `rows` into INR minor units, converting non-INR rows once at their persisted rate (DM-01). */
export function sumInrEquivalent(rows: readonly MoneyRow[]): ConvertedSum {
  let inrMinor = 0n;
  let notConvertedCount = 0;
  for (const row of rows) {
    const amount = BigInt(row.amountMinor);
    if (row.currency === 'INR') {
      inrMinor += amount;
      continue;
    }
    const fxScaled = row.fxRate === null ? null : parseFxRateScaled(row.fxRate);
    if (fxScaled === null) {
      // A foreign Payment with no persisted rate is excluded and surfaced — never coerced into
      // the INR sum (§2.3 step 3, ADM-124).
      notConvertedCount += 1;
      continue;
    }
    inrMinor += convertToInrMinor(amount, fxScaled);
  }
  return { inrMinor, notConvertedCount };
}

// ── The eight "Needs you now" predicates — each defined ONCE (ADM-022) ───────────────────────

/** DASH-05 — "to pack" is `READY_TO_SHIP` and NOTHING else (a `CONFIRMED` order is not to pack). */
export function toPackWhere(): SQL {
  return sql`o."status" = 'READY_TO_SHIP' AND o."deletedAt" IS NULL`;
}

/** DASH-06 — promised ship date already past, and not yet shipped/closed. */
export function lateWhere(now: Date): SQL {
  const today = istDateString(now);
  return sql`o."deletedAt" IS NULL
    AND o."promisedShipDate" IS NOT NULL
    AND o."promisedShipDate" < ${today}::date
    AND o."status" NOT IN ('SHIPPED', 'DELIVERED', 'COMPLETED', 'CANCELLED')`;
}

/** §5.2.3 row 7 — on hold (carries `holdReason`). */
export function onHoldWhere(): SQL {
  return sql`o."status" = 'ON_HOLD' AND o."deletedAt" IS NULL`;
}

/** DASH-09 — FAILED in last 7d on an order still `AWAITING_PAYMENT`, plus EVERY unresolved CHARGEBACK. */
export function paymentsFailedWhere(now: Date): SQL {
  const sevenDaysAgo = new Date(now.getTime() - 7 * DAY_MS);
  return sql`p."deletedAt" IS NULL AND (
    (p."status" = 'FAILED' AND p."createdAt" >= ${sevenDaysAgo} AND o."status" = 'AWAITING_PAYMENT')
    OR p."status" = 'CHARGEBACK'
  )`;
}

/** §5.2.3 row 4 — commissions waiting on the studio (no `DASH-nn`; this table is its definition). */
export function commissionsWaitingWhere(now: Date): SQL {
  const threeDaysAgo = new Date(now.getTime() - 3 * DAY_MS);
  // "QUOTED with no reply for > 3 days" is approximated by the quote's own age: the schema has no
  // reply timestamp on CommissionRequest, so `updatedAt` (the instant it became QUOTED) is the
  // most boring honest proxy. Flagged in the phase report.
  return sql`c."deletedAt" IS NULL AND (
    c."status" IN ('SUBMITTED', 'IN_REVIEW', 'REVISION_REQUESTED')
    OR (c."status" = 'QUOTED' AND c."updatedAt" < ${threeDaysAgo})
  )`;
}

/** DASH-08 — reviews awaiting approval. */
export function reviewsPendingWhere(): SQL {
  return sql`rv."status" = 'PENDING' AND rv."deletedAt" IS NULL`;
}

/** §5.2.3 row 8 — returns to action. */
export function returnsToActionWhere(): SQL {
  return sql`rt."status" IN ('REQUESTED', 'IN_TRANSIT', 'RECEIVED') AND rt."deletedAt" IS NULL`;
}

// ── The row loaders — COUNT and LIST, both from the one predicate above ───────────────────────

/** A single row's count and matching row-set — `count === list.length` by construction (ADM-022). */
export type RowResult = { readonly count: number; readonly list: readonly { readonly id: string }[] };

async function orderRow(tx: DashboardExecutor, where: SQL): Promise<RowResult> {
  const list = await tx.execute(sql`SELECT o."id" FROM "Order" o WHERE ${where} ORDER BY o."id"`);
  const rows = list.rows as unknown as ReadonlyArray<{ id: string }>;
  return { count: rows.length, list: rows.map((r) => ({ id: r.id })) };
}

/** DASH-05 — to pack. */
export function loadToPack(tx: DashboardExecutor): Promise<RowResult> {
  return orderRow(tx, toPackWhere());
}

/** DASH-06 — late. */
export function loadLate(tx: DashboardExecutor, now: Date): Promise<RowResult> {
  return orderRow(tx, lateWhere(now));
}

/** §5.2.3 row 7 — on hold. */
export function loadOnHold(tx: DashboardExecutor): Promise<RowResult> {
  return orderRow(tx, onHoldWhere());
}

/** DASH-09 — failed or disputed payments. Also reports whether any unresolved chargeback exists. */
export async function loadPaymentsFailed(
  tx: DashboardExecutor,
  now: Date,
): Promise<RowResult & { readonly hasChargeback: boolean }> {
  const list = await tx.execute(sql`
    SELECT p."id", (p."status" = 'CHARGEBACK') AS "isChargeback"
    FROM "Payment" p JOIN "Order" o ON o."id" = p."orderId"
    WHERE ${paymentsFailedWhere(now)}
    ORDER BY p."id"
  `);
  const rows = list.rows as unknown as ReadonlyArray<{ id: string; isChargeback: boolean }>;
  return {
    count: rows.length,
    list: rows.map((r) => ({ id: r.id })),
    hasChargeback: rows.some((r) => r.isChargeback),
  };
}

/** §5.2.3 row 4 — commissions waiting on you. */
export async function loadCommissionsWaiting(tx: DashboardExecutor, now: Date): Promise<RowResult> {
  const list = await tx.execute(
    sql`SELECT c."id" FROM "CommissionRequest" c WHERE ${commissionsWaitingWhere(now)} ORDER BY c."id"`,
  );
  const rows = list.rows as unknown as ReadonlyArray<{ id: string }>;
  return { count: rows.length, list: rows.map((r) => ({ id: r.id })) };
}

/** DASH-08 — reviews to approve. */
export async function loadReviewsPending(tx: DashboardExecutor): Promise<RowResult> {
  const list = await tx.execute(
    sql`SELECT rv."id" FROM "Review" rv WHERE ${reviewsPendingWhere()} ORDER BY rv."id"`,
  );
  const rows = list.rows as unknown as ReadonlyArray<{ id: string }>;
  return { count: rows.length, list: rows.map((r) => ({ id: r.id })) };
}

/** §5.2.3 row 8 — returns to action. */
export async function loadReturnsToAction(tx: DashboardExecutor): Promise<RowResult> {
  const list = await tx.execute(
    sql`SELECT rt."id" FROM "Return" rt WHERE ${returnsToActionWhere()} ORDER BY rt."id"`,
  );
  const rows = list.rows as unknown as ReadonlyArray<{ id: string }>;
  return { count: rows.length, list: rows.map((r) => ({ id: r.id })) };
}

/**
 * DASH-07 — unanswered messages: `COUNT(DISTINCT thread)` whose NEWEST `EnquiryMessage` has
 * `direction = INBOUND`, across every `threadType` (COMMISSION, TRADE, SUPPORT — the schema's
 * three; a public product question is a SUPPORT thread carrying a `productId`). The COUNT and the
 * thread list are built from ONE CTE, so the badge, Today's row 5 and `/enquiries` can never fork
 * (ADM-120, ADM-144). A thread is `(threadType, threadId)`; "newest" is `sentAt` (createdAt as a
 * tie-break).
 */
export async function loadUnansweredThreads(tx: DashboardExecutor): Promise<RowResult> {
  const list = await tx.execute(sql`
    WITH "latest" AS (
      SELECT DISTINCT ON (m."threadType", m."threadId")
        m."threadType" AS "threadType", m."threadId" AS "threadId", m."direction" AS "direction"
      FROM "EnquiryMessage" m
      WHERE m."deletedAt" IS NULL
      ORDER BY m."threadType", m."threadId", m."sentAt" DESC, m."createdAt" DESC
    )
    SELECT ("threadType"::text || ':' || "threadId"::text) AS "id"
    FROM "latest"
    WHERE "direction" = 'INBOUND'
    ORDER BY "id"
  `);
  const rows = list.rows as unknown as ReadonlyArray<{ id: string }>;
  return { count: rows.length, list: rows.map((r) => ({ id: r.id })) };
}

// ── DASH-01 / DASH-02 / DASH-04 — the cards (money) ──────────────────────────────────────────

/** DASH-01 — orders placed today (IST), excluding drafts and same-day cancellations (counted). */
export type OrdersTodayResult = { readonly count: number; readonly cancelledCount: number };

export async function loadOrdersToday(tx: DashboardExecutor, now: Date): Promise<OrdersTodayResult> {
  const start = istDayStart(now);
  const end = new Date(start.getTime() + DAY_MS);
  const result = await tx.execute(sql`
    SELECT
      COUNT(*) FILTER (WHERE o."status" NOT IN ('DRAFT', 'CANCELLED'))::int AS "count",
      COUNT(*) FILTER (WHERE o."status" = 'CANCELLED')::int AS "cancelled"
    FROM "Order" o
    WHERE o."placedAt" >= ${start} AND o."placedAt" < ${end} AND o."deletedAt" IS NULL
  `);
  const row = (result.rows as unknown as ReadonlyArray<{ count: number; cancelled: number }>)[0];
  return { count: row?.count ?? 0, cancelledCount: row?.cancelled ?? 0 };
}

/** DASH-02 — captured today minus refunds succeeded today, INR-equivalent (§2.3). "Cash in, minus refunds." */
export type CapturedTodayResult = {
  readonly capturedMinor: bigint;
  readonly currency: 'INR';
  readonly notConvertedCount: number;
};

async function capturedRows(tx: DashboardExecutor, start: Date, end: Date): Promise<readonly MoneyRow[]> {
  // "Captured" is signalled by `capturedAt` — written ONLY after a server-side verified capture
  // (NFR-SEC-272). A deposit counts on the day it clears (§10.4 DASH-02 edge case).
  const result = await tx.execute(sql`
    SELECT p."amountMinor"::text AS "amountMinor", p."currency" AS "currency", p."fxRate"::text AS "fxRate"
    FROM "Payment" p
    WHERE p."capturedAt" >= ${start} AND p."capturedAt" < ${end} AND p."deletedAt" IS NULL
  `);
  return result.rows as unknown as ReadonlyArray<MoneyRow>;
}

async function refundRows(tx: DashboardExecutor, start: Date, end: Date): Promise<readonly MoneyRow[]> {
  // A refund's INR-equivalent uses the PARENT Payment's captured-time rate — never a live or
  // re-derived rate (DM-01). Refund has no capture timestamp of its own; a succeeded refund is
  // `status = 'REFUNDED'`, and its success instant is `updatedAt` (flagged in the phase report).
  const result = await tx.execute(sql`
    SELECT r."amountMinor"::text AS "amountMinor", r."currency" AS "currency", pay."fxRate"::text AS "fxRate"
    FROM "Refund" r JOIN "Payment" pay ON pay."id" = r."paymentId"
    WHERE r."status" = 'REFUNDED' AND r."updatedAt" >= ${start} AND r."updatedAt" < ${end} AND r."deletedAt" IS NULL
  `);
  return result.rows as unknown as ReadonlyArray<MoneyRow>;
}

export async function loadCapturedToday(tx: DashboardExecutor, now: Date): Promise<CapturedTodayResult> {
  const start = istDayStart(now);
  const end = new Date(start.getTime() + DAY_MS);
  const captured = sumInrEquivalent(await capturedRows(tx, start, end));
  const refunded = sumInrEquivalent(await refundRows(tx, start, end));
  return {
    capturedMinor: captured.inrMinor - refunded.inrMinor, // captures minus refunds, bigint (AC-5)
    currency: 'INR',
    notConvertedCount: captured.notConvertedCount + refunded.notConvertedCount,
  };
}

/** DASH-04 — the 14-day sparkline: DASH-02 per IST day, 14 days ending today. No gap dropped. */
export type SparklinePoint = { readonly date: string; readonly capturedMinor: bigint };

export async function loadCapturedSparkline(
  tx: DashboardExecutor,
  now: Date,
): Promise<readonly SparklinePoint[]> {
  const todayStart = istDayStart(now);
  const windowStart = new Date(todayStart.getTime() - 13 * DAY_MS); // 14 days INCLUDING today
  const windowEnd = new Date(todayStart.getTime() + DAY_MS);

  // Bucket every row into its IST day; the 14 days are zero-filled so no day is silently absent.
  const buckets = new Map<string, bigint>();
  for (let i = 0; i < 14; i += 1) {
    const dayStart = new Date(windowStart.getTime() + i * DAY_MS);
    buckets.set(istDateString(dayStart), 0n);
  }
  const applyRow = (row: MoneyRow, dayIso: string, sign: bigint): void => {
    const one = sumInrEquivalent([row]).inrMinor;
    buckets.set(dayIso, (buckets.get(dayIso) ?? 0n) + sign * one);
  };
  // Each row carries its own timestamp so it lands in the right IST day (per-row conversion, DM-01).
  const capturedDated = await tx.execute(sql`
    SELECT p."amountMinor"::text AS "amountMinor", p."currency" AS "currency", p."fxRate"::text AS "fxRate",
           p."capturedAt" AS "at"
    FROM "Payment" p
    WHERE p."capturedAt" >= ${windowStart} AND p."capturedAt" < ${windowEnd} AND p."deletedAt" IS NULL
  `);
  for (const r of capturedDated.rows as unknown as ReadonlyArray<MoneyRow & { at: Date | string }>) {
    applyRow(r, istDateString(new Date(r.at)), 1n);
  }
  const refundedDated = await tx.execute(sql`
    SELECT r."amountMinor"::text AS "amountMinor", r."currency" AS "currency", pay."fxRate"::text AS "fxRate",
           r."updatedAt" AS "at"
    FROM "Refund" r JOIN "Payment" pay ON pay."id" = r."paymentId"
    WHERE r."status" = 'REFUNDED' AND r."updatedAt" >= ${windowStart} AND r."updatedAt" < ${windowEnd} AND r."deletedAt" IS NULL
  `);
  for (const r of refundedDated.rows as unknown as ReadonlyArray<MoneyRow & { at: Date | string }>) {
    applyRow(r, istDateString(new Date(r.at)), -1n);
  }

  return Array.from(buckets.entries())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, capturedMinor]) => ({ date, capturedMinor }));
}

// ── DASH-10 low stock / DASH-11 capacity ─────────────────────────────────────────────────────

/** DASH-10 — LIMITED_STOCK variants with `quantity − reservedQuantity ≤ 5`. Never a ONE_OF_A_KIND. */
export async function loadLowStock(tx: DashboardExecutor): Promise<number> {
  const result = await tx.execute(sql`
    SELECT COUNT(*)::int AS "count"
    FROM "ProductVariant" pv
    JOIN "Product" pr ON pr."id" = pv."productId"
    JOIN "InventoryItem" ii ON ii."variantId" = pv."id"
    WHERE pr."availabilityType" = 'LIMITED_STOCK'
      AND pr."deletedAt" IS NULL AND pv."deletedAt" IS NULL AND ii."deletedAt" IS NULL
      AND (ii."quantity" - ii."reservedQuantity") <= 5
  `);
  return (result.rows as unknown as ReadonlyArray<{ count: number }>)[0]?.count ?? 0;
}

/**
 * DASH-11 — capacity used this month: `COUNT(OrderLine MADE_TO_ORDER on orders confirmed this
 * month) ÷ Setting.capacitySlotsPerMonth`. The schema has no `confirmedAt`; "confirmed this
 * month" is approximated by `status` past confirmation with `placedAt` in this IST month (flagged
 * in the report). `capacity` is `null` when the `Setting` is absent — `—`, not a made-up ratio
 * (ADM-124).
 */
export type CapacityResult = {
  readonly usedSlots: number;
  readonly capacity: number | null;
  readonly ratioPct: number | null;
};

export async function loadCapacityUsed(tx: DashboardExecutor, now: Date): Promise<CapacityResult> {
  const monthStart = istMonthStart(now);
  const nextMonthStart = istMonthStart(new Date(monthStart.getTime() + 32 * DAY_MS));
  const used = await tx.execute(sql`
    SELECT COUNT(*)::int AS "count"
    FROM "OrderLine" ol JOIN "Order" o ON o."id" = ol."orderId"
    WHERE ol."availabilityTypeSnapshot" = 'MADE_TO_ORDER'
      AND ol."isVoided" = false AND ol."deletedAt" IS NULL AND o."deletedAt" IS NULL
      AND o."status" NOT IN ('DRAFT', 'AWAITING_PAYMENT', 'PLACED', 'CANCELLED')
      AND o."placedAt" >= ${monthStart} AND o."placedAt" < ${nextMonthStart}
  `);
  const usedSlots = (used.rows as unknown as ReadonlyArray<{ count: number }>)[0]?.count ?? 0;

  const setting = await tx.execute(sql`
    SELECT s."valueJson" AS "value" FROM "Setting" s
    WHERE s."scope" = 'GLOBAL' AND s."key" = 'capacitySlotsPerMonth' AND s."deletedAt" IS NULL
    LIMIT 1
  `);
  const value = (setting.rows as unknown as ReadonlyArray<{ value: unknown }>)[0]?.value;
  const capacity = typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
  const ratioPct = capacity === null ? null : Math.round((usedSlots / capacity) * 100);
  return { usedSlots, capacity, ratioPct };
}

// ── The studio queue (FR-ADMIN-032 — "what to make today") ───────────────────────────────────

/** One entry in the studio queue: a piece to make, ordered by `Order.queuePosition` (nulls last). */
export type StudioQueueEntry = {
  readonly kind: 'ORDER' | 'COMMISSION';
  readonly title: string;
  readonly customerFirstName: string | null;
  readonly promisedShipDate: string | null;
  /** A NUMBER (34c renders overdue as text, not colour alone). Negative ⇒ overdue by that many days. */
  readonly daysRemaining: number | null;
  readonly orderNumber: string | null;
};

/**
 * `IN_PRODUCTION` Orders with ≥1 line whose `availabilityTypeSnapshot ∈ {MADE_TO_ORDER,
 * PRE_ORDER}`, plus `IN_PROGRESS` commissions — ordered by `Order.queuePosition` NULLS LAST, then
 * `promisedShipDate` ASC. `queuePosition` is a column on `Order` (§1.1), never `OrderLine`.
 */
export async function loadStudioQueue(tx: DashboardExecutor, now: Date): Promise<readonly StudioQueueEntry[]> {
  const today = istDateString(now);
  const orders = await tx.execute(sql`
    SELECT DISTINCT ON (o."id")
      o."id" AS "id", o."orderNumber" AS "orderNumber", o."promisedShipDate" AS "promisedShipDate",
      o."queuePosition" AS "queuePosition", ol."titleSnapshot" AS "title",
      cust."firstName" AS "firstName"
    FROM "Order" o
    JOIN "OrderLine" ol ON ol."orderId" = o."id"
    LEFT JOIN "Customer" cust ON cust."id" = o."customerId"
    WHERE o."status" = 'IN_PRODUCTION' AND o."deletedAt" IS NULL AND ol."deletedAt" IS NULL
      AND ol."availabilityTypeSnapshot" IN ('MADE_TO_ORDER', 'PRE_ORDER')
    ORDER BY o."id", ol."createdAt"
  `);
  const commissions = await tx.execute(sql`
    SELECT c."id" AS "id", c."queuePosition" AS "queuePosition", c."sizeBrief" AS "title",
      cust."firstName" AS "firstName"
    FROM "CommissionRequest" c
    LEFT JOIN "Customer" cust ON cust."id" = c."customerId"
    WHERE c."status" = 'IN_PROGRESS' AND c."deletedAt" IS NULL
  `);

  const daysRemaining = (shipDate: string | null): number | null => {
    if (shipDate === null) return null;
    const ship = Date.parse(`${shipDate}T00:00:00.000Z`);
    const todayMs = Date.parse(`${today}T00:00:00.000Z`);
    return Math.round((ship - todayMs) / DAY_MS);
  };

  type OrderRow = {
    id: string;
    orderNumber: string;
    promisedShipDate: string | null;
    queuePosition: number | null;
    title: string;
    firstName: string | null;
  };
  type CommissionRow = { id: string; queuePosition: number | null; title: string | null; firstName: string | null };

  // An internal shape that carries the sort key alongside the domain entry, so `queuePosition`
  // (an `Order` column, §1.1) never leaks into the returned type.
  type Ranked = StudioQueueEntry & { readonly _queuePosition: number | null };

  const orderEntries: Ranked[] = (orders.rows as unknown as ReadonlyArray<OrderRow>).map((r) => ({
    kind: 'ORDER',
    title: r.title,
    customerFirstName: r.firstName,
    promisedShipDate: r.promisedShipDate,
    daysRemaining: daysRemaining(r.promisedShipDate),
    orderNumber: r.orderNumber,
    _queuePosition: r.queuePosition,
  }));

  const commissionEntries: Ranked[] = (commissions.rows as unknown as ReadonlyArray<CommissionRow>).map(
    (r) => ({
      kind: 'COMMISSION',
      title: r.title ?? 'Commission',
      customerFirstName: r.firstName,
      promisedShipDate: null,
      daysRemaining: null,
      orderNumber: null,
      _queuePosition: r.queuePosition,
    }),
  );

  // queuePosition ASC NULLS LAST, then promisedShipDate ASC (a null date sorts last too).
  return [...orderEntries, ...commissionEntries]
    .sort((a, b) => {
      const qa = a._queuePosition;
      const qb = b._queuePosition;
      if (qa !== qb) {
        if (qa === null) return 1;
        if (qb === null) return -1;
        return qa - qb;
      }
      const da = a.promisedShipDate ?? '9999-12-31';
      const db2 = b.promisedShipDate ?? '9999-12-31';
      return da < db2 ? -1 : da > db2 ? 1 : 0;
    })
    .map(({ _queuePosition, ...entry }) => {
      void _queuePosition;
      return entry;
    });
}

// ── The aggregate: one call per request, cached 60 s, stamped (ADM-024 / ADM-125) ─────────────

/** A metric that could not be read renders `—` (ADM-124): `null` ≠ `0`. */
export type DashboardSnapshot = {
  /** The stamp the UI renders — a VALUE the repository returns, never `new Date()` in the view (ADM-125). */
  readonly lastUpdatedAt: string;
  readonly needsYouNow: number | null;
  readonly paymentsFailed: number | null;
  readonly toPack: number | null;
  readonly late: number | null;
  readonly commissions: number | null;
  readonly messagesUnanswered: number | null;
  readonly reviewsPending: number | null;
  readonly onHold: number | null;
  readonly returns: number | null;
  readonly lowStock: number | null;
  readonly hasChargeback: boolean;
};

const CACHE_TTL_MS = 60_000; // ADM-024/125: counts are cached 60 s and carry a staleness stamp

/** A number when the loader resolved; `null` (→ `—`) when it threw — 34c's degraded seam (AC-7). */
async function settle(loader: Promise<number>): Promise<number | null> {
  return loader.then((n) => n).catch(() => null);
}

export type ConsoleDashboard = {
  /** The full snapshot, cached for 60 s (a second call inside the window runs no query — AC-11). */
  getSnapshot(): Promise<DashboardSnapshot>;
};

/**
 * The dashboard, bound to one executor. In production this is a MODULE SINGLETON on the pooled
 * client, so its 60 s cache is process-global and spans requests. A test binds it to a
 * transaction (with an injectable clock) to prove the cache and the stamp.
 */
export function createConsoleDashboard(
  tx: DashboardExecutor,
  now: () => Date = () => new Date(),
): ConsoleDashboard {
  let cached: { readonly at: number; readonly snapshot: DashboardSnapshot } | null = null;

  async function compute(): Promise<DashboardSnapshot> {
    const at = now();
    const [payments, toPack, late, onHold, commissions, reviews, returns, messages, lowStock] =
      await Promise.all([
        loadPaymentsFailed(tx, at).then((r) => r).catch(() => null),
        settle(loadToPack(tx).then((r) => r.count)),
        settle(loadLate(tx, at).then((r) => r.count)),
        settle(loadOnHold(tx).then((r) => r.count)),
        settle(loadCommissionsWaiting(tx, at).then((r) => r.count)),
        settle(loadReviewsPending(tx).then((r) => r.count)),
        settle(loadReturnsToAction(tx).then((r) => r.count)),
        settle(loadUnansweredThreads(tx).then((r) => r.count)),
        settle(loadLowStock(tx)),
      ]);

    const paymentsFailed = payments === null ? null : payments.count;
    const rows = [paymentsFailed, toPack, late, commissions, messages, reviews, onHold, returns];
    // The Today badge is the TOTAL of "Needs you now" (§10.2.2). A partial total would be a lie,
    // so if any of the eight rows could not be read, the total is unknown (`—`, ADM-124).
    const needsYouNow = rows.every((n) => n !== null)
      ? rows.reduce((sum: number, n) => sum + (n ?? 0), 0)
      : null;

    return {
      lastUpdatedAt: at.toISOString(),
      needsYouNow,
      paymentsFailed,
      toPack,
      late,
      commissions,
      messagesUnanswered: messages,
      reviewsPending: reviews,
      onHold,
      returns,
      lowStock,
      hasChargeback: payments?.hasChargeback ?? false,
    };
  }

  return {
    async getSnapshot(): Promise<DashboardSnapshot> {
      const current = cached;
      if (current !== null && now().getTime() - current.at < CACHE_TTL_MS) {
        return current.snapshot;
      }
      const snapshot = await compute();
      cached = { at: now().getTime(), snapshot };
      return snapshot;
    },
  };
}
