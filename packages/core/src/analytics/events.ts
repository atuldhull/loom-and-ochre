/**
 * core/analytics/events — the FLOW-21 product-event names as typed constants, behind a NO-OP sink
 * (phase 35c §2.2; PRD §4.21 FLOW-21). Framework-free: no React, no Next, no vendor SDK, no `any`.
 *
 * **The real sink is phase 48.** Until then `emitAnalyticsEvent` routes to `noopAnalyticsSink`,
 * which does nothing — so 35e's media actions and 35f's checklist can emit through ONE typed seam
 * today and gain delivery for free later, with no call-site change.
 *
 * **Server-side emit only. No third-party analytics script ever loads on the admin origin**
 * (canon §6 rule 7, standing brief §7): there is no PostHog tag here and there never will be. A
 * page that imported a vendor script would fail `check-admin-bundle`. This module is pure data +
 * a function; the transport (PostHog EU, masked) is a phase-48 adapter behind the sink port.
 */

/**
 * The closed set of FLOW-21 product event names. A name not in this map does not exist — the same
 * discipline every other closed vocabulary in this build follows. `SCREAMING_SNAKE` keys,
 * `lower_snake` values (the analytics wire convention).
 */
export const ANALYTICS_EVENTS = {
  /** A DRAFT was created from the three-question start (`product.create`). */
  PRODUCT_CREATED: 'product_created',
  /** A Product was set to publish later, at `publishedAt` (35d's `product.schedule`). */
  PRODUCT_SCHEDULED: 'product_scheduled',
  /** The publish gate passed and the Product went live (`product.publish`, or 35d's job). */
  PRODUCT_PUBLISHED: 'product_published',
  /** The publish gate refused and the Product stayed DRAFT (`product.publish`). */
  PRODUCT_PUBLISH_BLOCKED: 'product_publish_blocked',
  /** A live Product was returned to DRAFT (`product.unpublish`). */
  PRODUCT_UNPUBLISHED: 'product_unpublished',
  /** A Product was soft-archived (`product.archive`). */
  PRODUCT_ARCHIVED: 'product_archived',
  /** Alt text was rejected during upload (35e's `media.upload`). */
  PRODUCT_ALT_TEXT_REJECTED: 'product_alt_text_rejected',
} as const;

/** The union of every legal event name — the API 35e/35f/48 share. */
export type AnalyticsEventName = (typeof ANALYTICS_EVENTS)[keyof typeof ANALYTICS_EVENTS];

/** A JSON-serialisable property bag. Never PII, never a token (masked at the sink in phase 48). */
export type AnalyticsProps = Readonly<Record<string, string | number | boolean | null>>;

/**
 * THE PORT. Phase 48 supplies a real (server-side, EU, input-masking) implementation; today the
 * only implementation is the no-op below.
 */
export type AnalyticsSink = {
  emit(name: AnalyticsEventName, props?: AnalyticsProps): void;
};

/** The no-op sink — the ONLY sink until phase 48. It does nothing, on purpose. */
export const noopAnalyticsSink: AnalyticsSink = {
  emit(): void {
    // Intentionally empty. FLOW-21 delivery is phase 48; the seam exists now so call sites are ready.
  },
};

/**
 * Emit one FLOW-21 event. `sink` defaults to the no-op; a caller (or phase 48) may inject a real
 * one. Synchronous and side-effect-free by default — safe to call from a server action handler.
 */
export function emitAnalyticsEvent(
  name: AnalyticsEventName,
  props: AnalyticsProps = {},
  sink: AnalyticsSink = noopAnalyticsSink,
): void {
  sink.emit(name, props);
}
