/**
 * core/alerts — the alert pipeline's PURE half: the closed vocabulary, the channel map, the
 * throttles and the SEC-252 dedup key (phase 33d).
 *
 * REACHABLE ONLY VIA THE `"./alerts"` SUBPATH: `import { channelsFor } from '@repo/core/alerts'`.
 * Absent from the core barrel like `access`, `authz`, `audit`, `actions` and `pricing`: alerts are
 * about admin/owner events and have no business in the PUBLIC storefront bundle (`SEC-201`, canon §6
 * rule 7). No vendor SDK, no DB, no clock of its own.
 */

export { ALERT_CHANNELS, ALERT_TYPES } from './types';
export type { AlertChannel, AlertType } from './types';

export { channelsFor, dedupeKey, isThrottled, throttleFor } from './policy';
export type { ThrottlePolicy } from './policy';

export type { AlertDeliveryEvent, AlertPort } from './port';

export { REVERSAL_BY_TYPE, renderAlertEmail } from './templates';
export type { AlertDevice, AlertView, RenderedAlert } from './templates';
