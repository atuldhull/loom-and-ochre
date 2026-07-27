import 'server-only';

import { getAction } from '@repo/core/actions';
import {
  labelFor,
  orderNeedsYouNow,
  TODAY_VIEW_HREF,
  undoAffordanceFor,
  type TodayRow,
  type TodayRowKey,
  type UndoAffordance,
} from '@repo/core/console';
import { listRecentActivity, type RecentActivityRow } from '@repo/db/repositories/audit';
import {
  createConsoleDashboard,
  loadCapturedSparkline,
  loadCapturedToday,
  loadLowStock,
  loadOrdersToday,
  loadStudioQueue,
  type CapturedTodayResult,
  type DashboardSnapshot,
  type OrdersTodayResult,
  type SparklinePoint,
  type StudioQueueEntry,
} from '@repo/db/repositories/console-dashboard';
import { sql } from 'drizzle-orm';

import type { BadgeKey, BadgeValues } from '../ui/nav-config';

import { consoleAccessDeps, resolveConsoleAccess, type ConsoleAccessDeps } from './console-access';
import { consoleDatabase } from './database';

/**
 * console-dashboard — the ONE server read that turns the dashboard repository into nav badge
 * values (phase 34b §2.4; ADM-120, ADM-124, ADM-125, SM-03).
 *
 * **The badge and the Today row are the SAME server-computed number** (ADM-120): both come from
 * `@repo/db/repositories/console-dashboard`, computed once, cached 60 s. Nothing here runs a
 * count query of its own.
 *
 * **DEFAULT DENY, and a read is not exempt** (SM-03). This loader re-derives the session, derives
 * the mode and checks the capability THROUGH THE REAL GATE (`resolveConsoleAccess`) before it
 * touches the database. A forged payload, a session without the capability, or no session at all
 * is refused server-side and returns EMPTY badge values — every badge then renders `—`
 * (ADM-124), and nothing leaks about which gate failed. The badge is display only; the routes are
 * still denied by the same gate on every request.
 */

/** The one dashboard, a MODULE SINGLETON on the pooled client — its 60 s cache spans requests. */
const dashboard = createConsoleDashboard(consoleDatabase.db);

/** What the layout renders: the badge map and the `lastUpdatedAt` stamp the banners show (ADM-125). */
export type DashboardBadges = {
  readonly badgeValues: BadgeValues;
  /** `null` when the read was refused or could not run — the banner falls back to render time. */
  readonly lastUpdatedAt: string | null;
};

/** Nothing known: every badge renders `—` (ADM-124), and no stamp is claimed. */
const NO_BADGES: DashboardBadges = { badgeValues: {}, lastUpdatedAt: null };

/**
 * Map the snapshot to the eight badge keys. A `null` metric is OMITTED, so `console-nav` renders
 * the literal `—` (ADM-124: "not computed" is not `0`). Three badge keys have NO `DASH-nn` source
 * in 34b — `ordersNeedingAction`, `needsWork`, `missingAlt` — so they are always omitted here and
 * render `—` until the phase that defines them lands.
 */
export function toBadgeValues(snapshot: DashboardSnapshot): BadgeValues {
  const values: Partial<Record<BadgeKey, string>> = {};
  const set = (key: BadgeKey, value: number | null): void => {
    if (value !== null) values[key] = String(value);
  };
  set('needsYouNow', snapshot.needsYouNow); // §10.2.2: total of "Needs you now"
  set('unanswered', snapshot.messagesUnanswered); // DASH-07 — the Enquiries badge (AC-1)
  set('pending', snapshot.reviewsPending); // DASH-08
  set('lowStock', snapshot.lowStock); // DASH-10
  set('pastSla', snapshot.commissions); // §5.2.3 row 4 — commissions waiting on you
  return values;
}

/** The reads this loader depends on — injectable so the AC-12 authz test can stub them hostile. */
export type DashboardLoaderDeps = {
  readonly access: ConsoleAccessDeps;
  readonly loadSnapshot: () => Promise<DashboardSnapshot>;
};

/**
 * Decide the badge values for a caller carrying `rawToken`. Pure orchestration over `deps`, so
 * the same function the layout runs is the one the test drives with the client stubbed hostile.
 */
export async function resolveDashboardBadges(
  rawToken: string | undefined,
  deps: DashboardLoaderDeps,
): Promise<DashboardBadges> {
  // The gate first: session → mode → capability, default deny (SM-03). Fail CLOSED and leak
  // nothing about which check refused (the same posture as the route gate).
  const access = await resolveConsoleAccess(rawToken, deps.access).catch(() => null);
  if (access === null || access.kind !== 'ok') return NO_BADGES;

  // Only now do we read. A read that throws must not take the shell down — the badges fall back
  // to `—` and the page still renders (ADM-124).
  const snapshot = await deps.loadSnapshot().catch(() => null);
  if (snapshot === null) return NO_BADGES;

  return { badgeValues: toBadgeValues(snapshot), lastUpdatedAt: snapshot.lastUpdatedAt };
}

/** What the layout calls: the loader bound to production reads and the singleton dashboard. */
export function loadDashboardBadges(rawToken: string | undefined): Promise<DashboardBadges> {
  return resolveDashboardBadges(rawToken, {
    access: consoleAccessDeps,
    loadSnapshot: () => dashboard.getSnapshot(),
  });
}

/* ================================================================================================
 * The Today VIEW loader (phase 34c §2.1–§2.6).
 *
 * THE ONE RULE (ADM-120): the "Needs you now" counts come from THE SAME `getSnapshot()` the nav
 * badges do — `dashboard.getSnapshot()`, computed once, cached 60 s — so the number she taps and
 * the badge on the bar are provably one server-computed value. **No second count query is written
 * here.** The money cards, the sparkline and the studio queue come from 34b's SEPARATELY-EXPORTED,
 * SEPARATELY-THROWABLE loaders, so one can fail and render "This didn't load. Retry" while the rest
 * of the page keeps working (§2.1, AC-7); a single call would forfeit that seam.
 *
 * DEFAULT DENY, and a read is not exempt (SM-03): this re-derives the session through the REAL gate
 * before it touches a row, and returns `{ kind: 'denied' }` on any refusal — the page then renders
 * the whole-page failure copy, leaking nothing.
 * ============================================================================================== */

/** A card either loaded (its value) or it did not (→ "This didn't load. Retry"). `—` ≠ `0`. */
export type CardResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false };

/** One row of the `Recent activity` feed, with the undo affordance ADM-003 grants it (§2.6). */
export type TodayActivityRow = {
  readonly id: string;
  readonly at: string;
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly reason: string | null;
  readonly undo: UndoAffordance;
};

export type TodayCards = {
  readonly ordersToday: CardResult<OrdersTodayResult>;
  readonly capturedToday: CardResult<CapturedTodayResult>;
  readonly sparkline: CardResult<readonly SparklinePoint[]>;
};

/** Everything the Today page renders. `denied` short-circuits to the whole-page failure copy. */
export type TodayView =
  | { readonly kind: 'denied' }
  | {
      readonly kind: 'ok';
      /** The staleness stamp the offline banner and the cards render (ADM-024/125) — a repo value. */
      readonly lastUpdatedAt: string;
      /** Ordered, zero rows already hidden (`orderNeedsYouNow`); `[]` ⇒ "Nothing needs you." */
      readonly needsYouNow: readonly TodayRow[];
      readonly cards: TodayCards;
      readonly studio: CardResult<readonly StudioQueueEntry[]>;
      /** DASH-10, or `null` (→ `—`) when the read failed. */
      readonly lowStock: number | null;
      readonly recentActivity: CardResult<readonly TodayActivityRow[]>;
      /** `false` ⇒ a brand-new shop: "You have not listed anything yet." + one button (§2.7). */
      readonly hasAnyProduct: boolean;
      /** Every loader down ⇒ the whole-page "Today could not load." copy (AC-7). */
      readonly allFailed: boolean;
    };

/** The reads Today depends on — injectable so the loader is testable with the client stubbed. */
export type TodayLoaderDeps = {
  readonly access: ConsoleAccessDeps;
  /** THE ONE SOURCE for the "Needs you now" counts — the same snapshot the badges use (ADM-120). */
  readonly loadSnapshot: () => Promise<DashboardSnapshot>;
  readonly loadOrdersToday: () => Promise<OrdersTodayResult>;
  readonly loadCapturedToday: () => Promise<CapturedTodayResult>;
  readonly loadSparkline: () => Promise<readonly SparklinePoint[]>;
  readonly loadStudio: () => Promise<readonly StudioQueueEntry[]>;
  readonly loadLowStock: () => Promise<number>;
  readonly loadRecentActivity: () => Promise<readonly RecentActivityRow[]>;
  readonly hasAnyProduct: () => Promise<boolean>;
  /** Decide a ledger row's undo affordance from the registry (ADM-003). Injectable for tests. */
  readonly resolveUndo: (action: string) => UndoAffordance;
};

async function settleCard<T>(promise: Promise<T>): Promise<CardResult<T>> {
  return promise.then((value) => ({ ok: true as const, value })).catch(() => ({ ok: false as const }));
}

/** The eight rows, in §5.2.3 order, mapped from the ONE snapshot's counts (no recomputation). */
function needsYouNowRows(snapshot: DashboardSnapshot): readonly TodayRow[] {
  const specs: ReadonlyArray<readonly [TodayRowKey, number | null]> = [
    ['PAYMENTS_FAILED', snapshot.paymentsFailed],
    ['TO_PACK', snapshot.toPack],
    ['LATE', snapshot.late],
    ['COMMISSIONS', snapshot.commissions],
    ['MESSAGES', snapshot.messagesUnanswered],
    ['REVIEWS', snapshot.reviewsPending],
    ['ON_HOLD', snapshot.onHold],
    ['RETURNS', snapshot.returns],
  ];
  const rows: TodayRow[] = [];
  for (const [key, count] of specs) {
    // A metric that could not be read is not a work item — it is omitted, never shown as `0`.
    if (count === null) continue;
    rows.push({
      key,
      count,
      label: labelFor(key, count),
      href: TODAY_VIEW_HREF[key],
      // Only the payments row carries the chargeback flag that jumps it to the front (AC-03.5).
      hasChargeback: key === 'PAYMENTS_FAILED' ? snapshot.hasChargeback : false,
    });
  }
  return orderNeedsYouNow(rows);
}

/**
 * Decide the whole Today payload for a caller carrying `rawToken`. Pure orchestration over `deps`,
 * so the same function the page runs is the one a test drives with a loader stubbed to throw.
 */
export async function resolveTodayView(
  rawToken: string | undefined,
  deps: TodayLoaderDeps,
): Promise<TodayView> {
  const access = await resolveConsoleAccess(rawToken, deps.access).catch(() => null);
  if (access === null || access.kind !== 'ok') return { kind: 'denied' };

  const [snapshot, ordersToday, capturedToday, sparkline, studio, lowStock, recent, hasAnyProduct] =
    await Promise.all([
      deps.loadSnapshot().then((value) => value).catch(() => null),
      settleCard(deps.loadOrdersToday()),
      settleCard(deps.loadCapturedToday()),
      settleCard(deps.loadSparkline()),
      settleCard(deps.loadStudio()),
      deps.loadLowStock().then((value) => value).catch(() => null),
      settleCard(deps.loadRecentActivity()),
      deps.hasAnyProduct().then((value) => value).catch(() => true),
    ]);

  const recentActivity: CardResult<readonly TodayActivityRow[]> = recent.ok
    ? {
        ok: true,
        value: recent.value.map((row): TodayActivityRow => ({
          id: row.id,
          at: row.at.toISOString(),
          action: row.action,
          entityType: row.entityType,
          entityId: row.entityId,
          reason: row.reason,
          undo: deps.resolveUndo(row.action),
        })),
      }
    : { ok: false };

  const allFailed =
    snapshot === null &&
    !ordersToday.ok &&
    !capturedToday.ok &&
    !sparkline.ok &&
    !studio.ok &&
    lowStock === null &&
    !recentActivity.ok;

  return {
    kind: 'ok',
    // The stamp is a repository VALUE, never `new Date()` in the view (ADM-125); render time only
    // if even the snapshot could not be read.
    lastUpdatedAt: snapshot?.lastUpdatedAt ?? new Date().toISOString(),
    needsYouNow: snapshot === null ? [] : needsYouNowRows(snapshot),
    cards: { ordersToday, capturedToday, sparkline },
    studio,
    lowStock,
    recentActivity,
    hasAnyProduct,
    allFailed,
  };
}

const RECENT_ACTIVITY_LIMIT = 8;

/** Does the shop have any live Product at all? A brand-new shop (none) shows the empty-shell (§2.7). */
async function readHasAnyProduct(): Promise<boolean> {
  const result = await consoleDatabase.db.execute(
    sql`SELECT EXISTS (SELECT 1 FROM "Product" WHERE "deletedAt" IS NULL) AS "any"`,
  );
  return Boolean((result.rows as unknown as readonly { any: boolean }[])[0]?.any);
}

/** What the Today page calls: the loader bound to production reads and the singleton dashboard. */
export function loadTodayView(rawToken: string | undefined): Promise<TodayView> {
  const db = consoleDatabase.db;
  const now = new Date();
  return resolveTodayView(rawToken, {
    access: consoleAccessDeps,
    // THE SAME cached snapshot the nav badges read — one server-computed number (ADM-120).
    loadSnapshot: () => dashboard.getSnapshot(),
    loadOrdersToday: () => loadOrdersToday(db, now),
    loadCapturedToday: () => loadCapturedToday(db, now),
    loadSparkline: () => loadCapturedSparkline(db, now),
    loadStudio: () => loadStudioQueue(db, now),
    loadLowStock: () => loadLowStock(db),
    loadRecentActivity: () => listRecentActivity(db, RECENT_ACTIVITY_LIMIT),
    hasAnyProduct: readHasAnyProduct,
    resolveUndo: (action) => undoAffordanceFor(getAction(action)),
  });
}
