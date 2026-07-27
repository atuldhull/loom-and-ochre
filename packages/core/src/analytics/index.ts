/**
 * core/analytics — the FLOW-21 event vocabulary and its no-op sink (phase 35c §2.2).
 *
 * Reached at `@repo/core/analytics`, DELIBERATELY off the core barrel (`packages/core/src/index.ts`)
 * like `actions`, `access` and `authz`: server-side analytics has no business in the public
 * storefront bundle (canon §6 rule 7). The real transport is phase 48.
 */

export {
  ANALYTICS_EVENTS,
  emitAnalyticsEvent,
  noopAnalyticsSink,
} from './events';
export type { AnalyticsEventName, AnalyticsProps, AnalyticsSink } from './events';
