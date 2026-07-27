import 'server-only';

import { renderAlertEmail } from '@repo/core/alerts';
import type { AlertDeliveryEvent, AlertPort, AlertView } from '@repo/core/alerts';

/**
 * adapters/resend/alert-email — the EMAIL implementation of phase 33d's `AlertPort` (phase 33e §2.1).
 *
 * One `fetch` against Resend's REST endpoint (no SDK, like `email-port.ts`), sending the plain-text
 * alert `renderAlertEmail` produced. canon §3: this is the only file (besides `email-port.ts`) that
 * names Resend. It is a FACTORY taking its credentials as arguments — the CONSOLE is a separate
 * deployable with its own env parse, so it supplies `apiKey`/`from`/`to`, never `@repo/env`.
 *
 * **from the dedicated `alerts.` identity (`RESEND_ALERTS_FROM`), to `ADMIN_ALERT_EMAIL`, and NEVER
 * a `List-Unsubscribe` header** (§2.1): an owner alert is not marketing and must never be
 * unsubscribable or filterable as such. Delivery THROWS on failure so `alert/dispatch` (33d) retries
 * and a persistent failure escalates (`SEC-253`); it never rolls back the mutation that wrote the row.
 */

const API_URL = 'https://api.resend.com/emails';
const SEND_TIMEOUT_MS = 5000;

export type AlertEmailConfig = {
  readonly apiKey: string;
  /** `RESEND_ALERTS_FROM` — the `alerts.` identity. Never `mail.`/`news.`. */
  readonly from: string;
  /** `ADMIN_ALERT_EMAIL` — a mailbox on a DIFFERENT provider from the admin Google account (AL-05). */
  readonly to: string;
  /** e.g. `https://console…` — passed to `renderAlertEmail` to build the reversal/lock links. */
  readonly adminBaseUrl: string;
  /** ids `payloadJson` → the rendered `AlertView`, composed from `AuditLog`/`Session` (33e composer). */
  readonly compose: (event: AlertDeliveryEvent) => Promise<AlertView | null>;
  /**
   * Phase 33g — mint the ONE credential-bearing lock link (SEC-241), bound to THIS alert's id, at
   * delivery. Optional: when absent (a spec, the dev sink) the template renders a tokenless lock
   * slot. The signer lives in the console (`server/lock-link`); the adapter never sees `AUTH_SECRET`.
   */
  readonly mintLockUrl?: (alertEventId: string) => string;
  /** Injectable so a spec asserts the request without a real Resend account. */
  readonly fetchImpl?: typeof fetch;
};

/** False on the honest UNCONFIGURED defaults — the channel resolver then uses the dev sink instead. */
export function isAlertEmailConfigured(config: Pick<AlertEmailConfig, 'apiKey' | 'from' | 'to'>): boolean {
  return (
    config.apiKey !== 'unconfigured' &&
    config.from !== 'unconfigured' &&
    config.to !== 'unconfigured' &&
    config.apiKey.length > 0 &&
    config.from.length > 0 &&
    config.to.length > 0
  );
}

export function createAlertEmailPort(config: AlertEmailConfig): AlertPort {
  const doFetch = config.fetchImpl ?? fetch;

  return {
    async deliver(event: AlertDeliveryEvent): Promise<void> {
      const view = await config.compose(event);
      // No view means the row's ids no longer resolve (a deleted entity, a race). Skip rather than
      // retry-loop forever — there is nothing to render, and the AuditLog still holds the truth.
      if (view === null) return;

      const lockUrl = config.mintLockUrl?.(event.alertEventId);
      const { subject, text } = renderAlertEmail(view, config.adminBaseUrl, lockUrl);

      const response = await doFetch(API_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          'Content-Type': 'application/json',
        },
        // `text` only, no `html`. NO `List-Unsubscribe` — an owner alert is not marketing. `from`
        // is the `alerts.` identity supplied by config; `reply_to`/unsubscribe are never set.
        body: JSON.stringify({ from: config.from, to: [config.to], subject, text }),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });

      // THROW on failure so the dispatcher retries (33d); a persistent failure escalates (SEC-253).
      if (!response.ok) throw new Error(`alert email failed: HTTP ${response.status}`);
    },
  };
}
