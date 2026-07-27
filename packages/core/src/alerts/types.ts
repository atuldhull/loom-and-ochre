/**
 * core/alerts/types — the CLOSED alert vocabulary (phase 33d; canon §7.18.1 AL-01, §8.2 #36).
 *
 * These mirror the database enums `alert_type` / `alert_channel` (phase 3 + 5a) exactly — `core/`
 * cannot import a Drizzle `pgEnum`, so the closed list is restated here, and a spec asserts the two
 * agree. **The type list is closed at EIGHT and there is no ninth, ever** (AL-01): an outcome like
 * `REFUSED_FORGED_CONFIRMATION` lives in `payloadJson`, never in a new `AlertType`.
 *
 * **There is no `SMS` and no `PUSH`** — canon v2.1 removed PRD §20.4.7's dead `EMAIL|SMS|PUSH`
 * because neither had a vendor (`RISK-01`). A CI grep (`scripts/check-no-sms-push.ts`) fails the
 * build if either string reappears in source.
 */

/** The eight, in the database's declared order (enums.ts). */
export const ALERT_TYPES = [
  'NEW_DEVICE_SIGNIN',
  'PRICE_CHANGE',
  'DELETION',
  'REFUND',
  'PAYOUT_DRIFT',
  'FAILED_ADMIN_LOGIN_BURST',
  'RECOVERY_CODE_USED',
  'KILL_SWITCH_USED',
] as const;

export type AlertType = (typeof ALERT_TYPES)[number];

/** The two, and only two (AL-01). One alert on both channels is TWO rows (`channel` is NOT NULL). */
export const ALERT_CHANNELS = ['EMAIL', 'PHONE_CALL'] as const;

export type AlertChannel = (typeof ALERT_CHANNELS)[number];
