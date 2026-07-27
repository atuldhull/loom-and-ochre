import type { AlertChannel, AlertType } from './types';

/**
 * core/alerts/port — the delivery PORT (phase 33d §2.4). canon §3: the vendor's name lives in
 * `adapters/` and nowhere else, so `core/` describes delivery as one method and never learns whether
 * it is Resend, Better Stack, or the dev sink that appends to `.dev-alerts.log`.
 */

/** One `AlertEvent` row, reduced to what a channel needs to deliver it. */
export type AlertDeliveryEvent = {
  readonly alertEventId: string;
  readonly type: AlertType;
  readonly channel: AlertChannel;
  /** Already-scrubbed JSON (no PAN/CVV, no secret) — the template renders it; delivery does not. */
  readonly payloadJson: unknown;
  readonly createdAt: Date;
};

/**
 * Deliver one event on one channel. Throws on failure — the dispatch job retries, and a persistent
 * failure escalates (`SEC-253`). It NEVER rolls back the mutation that wrote the row: a committed
 * price change is never un-done by an alert that could not be sent.
 */
export interface AlertPort {
  deliver(event: AlertDeliveryEvent, channel: AlertChannel): Promise<void>;
}
