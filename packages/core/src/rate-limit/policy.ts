/**
 * core/rate-limit/policy — THE PURE POLICY TABLE for every public write (phase 49B §2.1).
 *
 * PURE AND FRAMEWORK-FREE (constraint §4): no Redis client, no `pg`, no vendor SDK, no
 * `process.env`, no `Date`. It is nothing but the ENDPOINTS, the NUMBERS and the TYPES. The I/O
 * — the two-tier counter, the 429, the `Retry-After`, the alert — lives in each app's
 * `lib/rate-limit.ts` and in `adapters/upstash/`. This file is testable with a table of literals
 * and nothing else (`tests/core/rate-limit/policy.test.ts`).
 *
 * THE NUMBERS ARE PRD §19.11.1's, COPIED, NOT INVENTED (constraint §4). Where §19.11.1 states a
 * window, that window is here to the second. Where §19.11.1 is SILENT on a window (the cart- and
 * customer-scoped rows), the most boring bounded choice is used and FLAGGED in the comment on the
 * row — never a number pulled out of the air.
 *
 * ── THE ONE DELIBERATE DIVERGENCE FROM §19.11.1, AND ITS AUTHORITY (phase 49B §1.1 #1) ──────────
 * §19.11.1's "on breach" column escalates several endpoints to **Cloudflare Turnstile** before the
 * block. **We do not ship Turnstile.** Phase 14 ruled it out (FLOW-12.7 forbids a third-party
 * script on the public origin; PRD §5.1.24 "No CAPTCHA", WCAG 2.2 3.3.8), and phases 14/16 shipped
 * without it. So wherever §19.11.1 says "Turnstile → block", we **skip the challenge rung and go
 * straight to the block** — same numbers, same windows, same `Retry-After`, one fewer rung. That is
 * why `Breach` carries `blockSeconds` + `alerts` and has **no challenge field**: there is no seam
 * here for a challenge to be configured into, by construction. `core/spam`'s `ChallengePort` stays
 * `NoopChallenge`. This is the ONLY place 49B departs from §19.11.1, and ONLY in its "on breach"
 * column — NEVER in its numbers.
 *
 * ── THREE §19.11.1 ROWS ARE NOT WINDOWED COUNTERS (phase 49B §2.1) ───────────────────────────────
 * They are asserted where they actually live and are NOT re-implemented as buckets here:
 *   - Checkout start "3 concurrent ACTIVE reservations per cart · 5 per IP" is a CONCURRENCY CAP in
 *     the reservation transaction. `CHECKOUT_START`'s bucket covers ONLY the `10 / min / IP` rung.
 *   - Review submit "1 per Order-Product pair, ever" is a DB UNIQUE constraint (canon §8.2 entity
 *     28). `REVIEW_SUBMIT`'s bucket covers ONLY the `3 / customer / day` rung.
 *   - Coupon "3 distinct invalid codes / cart" is a DISTINCT-VALUE counter, modelled EXPLICITLY as
 *     `COUPON_DISTINCT_INVALID_CODE_BUCKET` below — a second cart-keyed bucket that increments only
 *     on an invalid code, NOT folded into the `5 attempts / cart` bucket.
 */

/**
 * Every public write the shop will ever expose (phase 49B §2.1). Most are FORWARD-LOOKING: in M1
 * (enquiry-only, RELEASE-PLAN D1) the only ones with a live route are `CONTACT` (phase 14) and
 * `CSP_REPORT` (phase 49A). The rest are M2/M4 commerce and feature endpoints — the TABLE defines
 * them all (pure), but `enforce()` is wired only into the routes that EXIST. See each app's
 * `lib/rate-limit.ts` and `scripts/security/rate-limit-coverage.ts`.
 */
export type WriteEndpoint =
  | 'OTP_REQUEST'
  | 'OTP_VERIFY'
  | 'EMAIL_CHANGE'
  | 'CART_ADD'
  | 'CHECKOUT_START'
  | 'PAYMENT_INTENT'
  | 'COUPON_APPLY'
  | 'GIFT_CARD_BALANCE'
  | 'GUEST_ORDER_LOOKUP'
  | 'CONTACT'
  | 'COMMISSION_SUBMIT'
  | 'TRADE_ENQUIRY'
  | 'REVIEW_SUBMIT'
  | 'REVIEW_PHOTO_UPLOAD'
  | 'WAITLIST_JOIN'
  | 'NEWSLETTER_SIGNUP'
  | 'CSP_REPORT';

/**
 * The identity a bucket counts against. Exactly these five, and no sixth (phase 49B §2.1: "invent
 * no fourth way", and by extension no sixth key). Two §19.11.1 identities have no key of their
 * own here and are mapped onto these, FLAGGED on each row that does it:
 *   - "per account" (email change) and "per customer" (reviews) → the nearest stable identity we
 *     hold. `EMAIL` for an account (its current address); `SESSION` for a signed-in customer.
 *   - "per code" (OTP verify) and "per review" (review photos) are per-child-record caps enforced
 *     in their own domain, not windowed buckets — see the rows.
 */
export type BucketScope = 'IP' | 'EMAIL' | 'SESSION' | 'CART' | 'ORDER';

/** One windowed fixed-window counter: `limit` events per `windowSeconds`, keyed by `by`. */
export type Bucket = {
  readonly by: BucketScope;
  readonly limit: number;
  readonly windowSeconds: number;
};

/**
 * What happens ON a breach. **NOT a challenge** (§1.1 #1 — there is deliberately no challenge
 * field). `blockSeconds` is §19.11.1's "on breach" duration where it names one ("1 h block"), or
 * the shortest bucket window where §19.11.1 only says "429 with an honest message" — the LIVE
 * limiter computes the actual `Retry-After` from the window rollover, so `blockSeconds` is the
 * declared policy figure a fixed-block endpoint (e.g. OTP) honours when its feature is built.
 * `alerts` is true for the four burst classes §19.11.1 + SEC-23 say must alert the owner: auth,
 * coupon-enumeration, order-lookup and payment-intent.
 */
export type Breach = {
  readonly blockSeconds: number;
  readonly alerts: boolean;
};

export type EndpointPolicy = {
  readonly buckets: readonly Bucket[];
  readonly onBreach: Breach;
};

const MINUTE = 60;
const HOUR = 60 * 60;
const DAY = 24 * HOUR;

/**
 * The 30-day cart lifetime (canon §4: "Cart persists 30 days"), used as the window for the
 * cart-scoped coupon rows because §19.11.1 gives them NO window — "5 attempts / cart" and "3
 * distinct invalid codes / cart" mean "for the life of the cart". Keyed by `cartId`, a 30-day
 * window ≈ the cart's life. FLAGGED: §19.11.1 is silent on the window; this is the most boring
 * faithful reading, revisited when coupons (M2) are built.
 */
const CART_LIFETIME = 30 * DAY;

/**
 * PRD §19.11.1, endpoint by endpoint, numbers copied verbatim. The "on breach" column is honoured
 * EXCEPT that every "Turnstile → block" collapses to a straight block (§1.1 #1).
 */
export const WRITE_LIMITS: Readonly<Record<WriteEndpoint, EndpointPolicy>> = Object.freeze({
  /** §19.11.1 "Sign-in / OTP request": 3 / email / 15 min · 10 / IP / h · 30 / IP / day. Auth → alerts. */
  OTP_REQUEST: {
    buckets: [
      { by: 'EMAIL', limit: 3, windowSeconds: 15 * MINUTE },
      { by: 'IP', limit: 10, windowSeconds: HOUR },
      { by: 'IP', limit: 30, windowSeconds: DAY },
    ],
    onBreach: { blockSeconds: HOUR, alerts: true },
  },
  /**
   * §19.11.1 "OTP verify": 5 / code (code dies) · 10 failures / email / h. The "5 / code" rung is a
   * PER-CODE attempt cap that expires the code — a child-record cap in the OTP domain (phase 16, not
   * built), NOT a windowed bucket and NOT keyable by any `BucketScope`. The windowed rung is here.
   * Auth → alerts.
   */
  OTP_VERIFY: {
    buckets: [{ by: 'EMAIL', limit: 10, windowSeconds: HOUR }],
    onBreach: { blockSeconds: HOUR, alerts: true },
  },
  /**
   * §19.11.1 "Email change": 3 / account / day. Keyed by `EMAIL` (the account's current address) —
   * `BucketScope` has no ACCOUNT key. "Notify both addresses" is a domain email, not an owner
   * AlertEvent, so `alerts` is false.
   */
  EMAIL_CHANGE: {
    buckets: [{ by: 'EMAIL', limit: 3, windowSeconds: DAY }],
    onBreach: { blockSeconds: DAY, alerts: false },
  },
  /** §19.11.1 "Add to cart": 20 / min / IP · 60 / min / session. "429 with an honest message." */
  CART_ADD: {
    buckets: [
      { by: 'IP', limit: 20, windowSeconds: MINUTE },
      { by: 'SESSION', limit: 60, windowSeconds: MINUTE },
    ],
    onBreach: { blockSeconds: MINUTE, alerts: false },
  },
  /**
   * §19.11.1 "Reservation / checkout start": 10 / min / IP (the ONLY windowed rung, here) · 3
   * concurrent ACTIVE reservations / cart · 5 per IP. The two concurrency caps are NOT buckets —
   * they are a `COUNT(*) WHERE status='ACTIVE'` in the reservation transaction (asserted where the
   * reservation engine lives; not re-implemented here — §2.1).
   */
  CHECKOUT_START: {
    buckets: [{ by: 'IP', limit: 10, windowSeconds: MINUTE }],
    onBreach: { blockSeconds: MINUTE, alerts: false },
  },
  /**
   * §19.11.1 "Payment-intent creation": 5 / cart / h · 10 / IP / h · 20 / email / day.
   * AMENDMENT-01: hosted checkout means a burst here is an ENUMERATION + COST risk, not a card risk
   * — but it still alerts (card-testing / cost). Payment-intent → alerts.
   */
  PAYMENT_INTENT: {
    buckets: [
      { by: 'CART', limit: 5, windowSeconds: HOUR },
      { by: 'IP', limit: 10, windowSeconds: HOUR },
      { by: 'EMAIL', limit: 20, windowSeconds: DAY },
    ],
    onBreach: { blockSeconds: HOUR, alerts: true },
  },
  /**
   * §19.11.1 "Coupon apply": 5 attempts / cart · 20 / IP / h. The "3 distinct invalid codes / cart"
   * rung is a DISTINCT-VALUE counter modelled SEPARATELY as `COUPON_DISTINCT_INVALID_CODE_BUCKET`,
   * NOT folded into the attempts bucket. An invalid-code burst is code enumeration → alerts.
   */
  COUPON_APPLY: {
    buckets: [
      { by: 'CART', limit: 5, windowSeconds: CART_LIFETIME },
      { by: 'IP', limit: 20, windowSeconds: HOUR },
    ],
    onBreach: { blockSeconds: HOUR, alerts: true },
  },
  /** §19.11.1 "Gift-card balance check": 3 / IP / h. "Turnstile immediately" → straight to block. */
  GIFT_CARD_BALANCE: {
    buckets: [{ by: 'IP', limit: 3, windowSeconds: HOUR }],
    onBreach: { blockSeconds: HOUR, alerts: false },
  },
  /**
   * §19.11.1 "Guest order lookup": 5 / IP / h · 20 / IP / day · 3 per order-number / day. A scan of
   * `LO-1xxxx` order numbers → alerts (order-lookup burst).
   */
  GUEST_ORDER_LOOKUP: {
    buckets: [
      { by: 'IP', limit: 5, windowSeconds: HOUR },
      { by: 'IP', limit: 20, windowSeconds: DAY },
      { by: 'ORDER', limit: 3, windowSeconds: DAY },
    ],
    onBreach: { blockSeconds: HOUR, alerts: true },
  },
  /**
   * §19.11.1 "Contact / enquiry form": 3 / IP / h · 5 / email / day. LIVE in M1 (phase 14). These
   * numbers match `core/spam`'s `ENQUIRY_IP_WINDOW` / `ENQUIRY_EMAIL_WINDOW` exactly (asserted in
   * the policy test), because the enquiry action's enforcement delegates to that limiter. "Turnstile"
   * → straight to block.
   */
  CONTACT: {
    buckets: [
      { by: 'IP', limit: 3, windowSeconds: HOUR },
      { by: 'EMAIL', limit: 5, windowSeconds: DAY },
    ],
    onBreach: { blockSeconds: HOUR, alerts: false },
  },
  /** §19.11.1 "Commission brief submit": 2 / IP / h · 3 / email / day. "Turnstile" → straight to block. */
  COMMISSION_SUBMIT: {
    buckets: [
      { by: 'IP', limit: 2, windowSeconds: HOUR },
      { by: 'EMAIL', limit: 3, windowSeconds: DAY },
    ],
    onBreach: { blockSeconds: HOUR, alerts: false },
  },
  /** §19.11.1 "Trade enquiry": 2 / IP / h. "Turnstile" → straight to block. */
  TRADE_ENQUIRY: {
    buckets: [{ by: 'IP', limit: 2, windowSeconds: HOUR }],
    onBreach: { blockSeconds: HOUR, alerts: false },
  },
  /**
   * §19.11.1 "Review submit": 3 / customer / day (the ONLY windowed rung, here) · 1 per Order-Product
   * pair EVER. The ever-unique rung is a DB UNIQUE constraint (canon §8.2 entity 28), asserted, not a
   * bucket. Keyed by `SESSION` — `BucketScope` has no CUSTOMER key and a review requires a signed-in
   * customer. FLAGGED: revisit when reviews (phase 42) are built.
   */
  REVIEW_SUBMIT: {
    buckets: [{ by: 'SESSION', limit: 3, windowSeconds: DAY }],
    onBreach: { blockSeconds: DAY, alerts: false },
  },
  /**
   * §19.11.1 "Review photo upload": 4 / review · 10 / customer / day. The "4 / review" rung is a
   * per-review child-record cap (phase 42), not a windowed bucket keyable here. Keyed by `SESSION`
   * for the customer/day rung, as with `REVIEW_SUBMIT`.
   */
  REVIEW_PHOTO_UPLOAD: {
    buckets: [{ by: 'SESSION', limit: 10, windowSeconds: DAY }],
    onBreach: { blockSeconds: DAY, alerts: false },
  },
  /**
   * §19.11.1 "Waitlist join": 5 / IP / h · 1 per email per Product. The "1 per email per Product"
   * rung is a silent DEDUP (a uniqueness), not a windowed bucket — enforced when waitlists (phase 41)
   * are built. "Deduplicated silently."
   */
  WAITLIST_JOIN: {
    buckets: [{ by: 'IP', limit: 5, windowSeconds: HOUR }],
    onBreach: { blockSeconds: HOUR, alerts: false },
  },
  /** §19.11.1 "Newsletter signup": 3 / IP / h. "Turnstile" → straight to block. */
  NEWSLETTER_SIGNUP: {
    buckets: [{ by: 'IP', limit: 3, windowSeconds: HOUR }],
    onBreach: { blockSeconds: HOUR, alerts: false },
  },
  /**
   * CSP / Trusted-Types report collector (phase 49A §2.4). NOT a §19.11.1 row — §19.11.1 has no CSP
   * endpoint — so this carries 49A's own stop-gap figure, 60 / min / IP, now enforced by the real
   * limiter. A report is fire-and-forget and the browser ignores the status, so a breach just blocks
   * the flood for the minute; no alert.
   */
  CSP_REPORT: {
    buckets: [{ by: 'IP', limit: 60, windowSeconds: MINUTE }],
    onBreach: { blockSeconds: MINUTE, alerts: false },
  },
});

/**
 * The coupon "3 distinct invalid codes / cart" control (§19.11.1, §19.11.3), modelled EXPLICITLY
 * and SEPARATELY from `COUPON_APPLY`'s "5 attempts / cart" bucket (phase 49B §2.1: "do NOT fold it
 * into the attempts bucket"). It is a DISTINCT-VALUE counter: it increments only the FIRST time a
 * given invalid code is seen for a cart — so three tries at ONE wrong code is one distinct code,
 * not three (proved by `tests/rate-limit/coupon-distinct-codes.test.ts`). Dormant until coupons
 * (M2) are built; `couponDistinctInvalidCodeTripped` is the pure decision it will use.
 */
export const COUPON_DISTINCT_INVALID_CODE_BUCKET: Bucket = Object.freeze({
  by: 'CART',
  limit: 3,
  windowSeconds: CART_LIFETIME,
});

/**
 * Fold one more invalid coupon code into a cart's DISTINCT-invalid-code set, and report the new
 * distinct count and whether the code was new. Pure — the caller owns the set (Redis/Postgres in
 * M2). Normalises the code so `SAVE10` and `save10 ` are ONE code, exactly as a human retyping a
 * wrong code would expect.
 */
export function recordInvalidCouponCode(
  seenCodes: ReadonlySet<string>,
  rawCode: string,
): { readonly distinctCount: number; readonly wasNew: boolean } {
  const code = rawCode.trim().toLowerCase();
  const wasNew = !seenCodes.has(code);
  const distinctCount = wasNew ? seenCodes.size + 1 : seenCodes.size;
  return { distinctCount, wasNew };
}

/**
 * Has the cart hit the distinct-invalid-code ceiling? §19.11.1 says "3 distinct invalid codes /
 * cart TRIPS" — the third distinct code is the trip, so the ceiling is `>=` the limit (distinct
 * from the attempts bucket, which allows up to its limit and trips on the next).
 */
export function couponDistinctInvalidCodeTripped(distinctCount: number): boolean {
  return distinctCount >= COUPON_DISTINCT_INVALID_CODE_BUCKET.limit;
}

/** Every endpoint the table defines — for the coverage lint and the policy test. */
export const WRITE_ENDPOINTS = Object.keys(WRITE_LIMITS) as readonly WriteEndpoint[];

/** Narrow an arbitrary string to a `WriteEndpoint` (used by the coverage lint). */
export function isWriteEndpoint(value: string): value is WriteEndpoint {
  return Object.prototype.hasOwnProperty.call(WRITE_LIMITS, value);
}
