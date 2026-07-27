import { ALERT_TYPES, type AlertChannel, type AlertType } from './types';

/**
 * core/alerts/policy — the channel map, the throttles and the SEC-252 dedup key, PURE (phase 33d;
 * canon §7.18.1 AL-04, `SEC-252`).
 *
 * No DB, no vendor, no clock of its own — the clock is injected. *An owner who has learned to ignore
 * her alerts has no alerts at all*, so both halves matter: the throttle keeps the routine ones from
 * becoming noise, and the dedup collapses a flood to one row — but neither may ever suppress the two
 * "someone is inside your studio" alerts (`KILL_SWITCH_USED`, `RECOVERY_CODE_USED`).
 */

const MINUTE_MS = 60_000;
const FIVE_MINUTES_MS = 5 * MINUTE_MS;
const HOUR_MS = 60 * MINUTE_MS;

/**
 * AL-04's channel map. **EMAIL for all eight; PHONE_CALL additionally for exactly these four** — the
 * events that mean "someone may be inside your studio" or "money/your door is moving". No other
 * type rings the phone (31b: the phone is for "money is moving or the shop is down").
 */
const PHONE_CALL_TYPES: ReadonlySet<AlertType> = new Set<AlertType>([
  'NEW_DEVICE_SIGNIN',
  'RECOVERY_CODE_USED',
  'KILL_SWITCH_USED',
  'FAILED_ADMIN_LOGIN_BURST',
]);

/** The channels a type is delivered on, in a stable order (`EMAIL` first). One row PER channel. */
export function channelsFor(type: AlertType): readonly AlertChannel[] {
  return PHONE_CALL_TYPES.has(type) ? ['EMAIL', 'PHONE_CALL'] : ['EMAIL'];
}

/**
 * The throttle for a type, stated for ALL EIGHT — an unstated throttle is one someone will invent
 * (AL-04):
 *  - `NONE`     — no throttle at all: `PRICE_CHANGE`, `REFUND`, `NEW_DEVICE_SIGNIN`.
 *  - `NEVER`    — must NEVER be throttled, ever: `KILL_SWITCH_USED`, `RECOVERY_CODE_USED`. Distinct
 *                 from `NONE` on purpose — this is a safety invariant, and only SEC-252's per-minute
 *                 dedup may ever collapse these two.
 *  - `WINDOW`   — batched: `DELETION` (5 min), `FAILED_ADMIN_LOGIN_BURST` (1 hour).
 *  - `PER_RUN`  — at most once per reconciliation run: `PAYOUT_DRIFT`.
 */
export type ThrottlePolicy =
  | { readonly kind: 'NONE' }
  | { readonly kind: 'NEVER' }
  | { readonly kind: 'WINDOW'; readonly windowMs: number }
  | { readonly kind: 'PER_RUN' };

const THROTTLES: Readonly<Record<AlertType, ThrottlePolicy>> = {
  PRICE_CHANGE: { kind: 'NONE' },
  REFUND: { kind: 'NONE' },
  NEW_DEVICE_SIGNIN: { kind: 'NONE' },
  KILL_SWITCH_USED: { kind: 'NEVER' },
  RECOVERY_CODE_USED: { kind: 'NEVER' },
  DELETION: { kind: 'WINDOW', windowMs: FIVE_MINUTES_MS },
  FAILED_ADMIN_LOGIN_BURST: { kind: 'WINDOW', windowMs: HOUR_MS },
  PAYOUT_DRIFT: { kind: 'PER_RUN' },
};

export function throttleFor(type: AlertType): ThrottlePolicy {
  return THROTTLES[type];
}

/**
 * Should THIS emission be SUPPRESSED by the throttle, given the last time this type was emitted?
 * `NONE`/`NEVER` are never suppressed. `WINDOW` suppresses a second emission inside the window.
 * `PER_RUN` suppresses any emission after the first this run (`lastEmittedAt` non-null). The clock
 * is injected — a spec crosses a boundary without `sleep`.
 */
export function isThrottled(type: AlertType, lastEmittedAt: Date | null, now: Date): boolean {
  const policy = THROTTLES[type];
  switch (policy.kind) {
    case 'NONE':
    case 'NEVER':
      return false;
    case 'PER_RUN':
      return lastEmittedAt !== null;
    case 'WINDOW':
      return lastEmittedAt !== null && now.getTime() - lastEmittedAt.getTime() < policy.windowMs;
  }
}

/**
 * `SEC-252` — the dedup key. **`(type, entityId, channel, minute)`**, and `channel` is in the key
 * DELIBERATELY: `AlertEvent.channel` is `NOT NULL` and one alert on two channels is two rows (phase
 * 31d writes `RECOVERY_CODE_USED` twice, one per channel), so a key without `channel` would reject a
 * legitimate second row. This preserves SEC-252's intent — *she is not told the same thing twice on
 * the same channel in the same minute* — and is the narrowest change consistent with the schema.
 * (SEC-252's printed `(type, entityId, minute)` is a canon-vs-schema wording gap, flagged.)
 *
 * A null `entityId` (an alert about no single entity, e.g. a login burst) collapses to the literal
 * `none`, so such alerts still dedup per channel per minute.
 */
export function dedupeKey(input: {
  readonly type: AlertType;
  readonly entityId: string | null;
  readonly channel: AlertChannel;
  readonly at: Date;
}): string {
  const minute = Math.floor(input.at.getTime() / MINUTE_MS);
  return `alert:${input.type}:${input.entityId ?? 'none'}:${input.channel}:${minute}`;
}

/** Re-exported so a spec can iterate the whole enum rather than a hand-picked list (AC 2/3). */
export { ALERT_TYPES };
