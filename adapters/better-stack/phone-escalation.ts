import 'server-only';

import type { AlertDeliveryEvent, AlertPort, AlertType } from '@repo/core/alerts';

/**
 * adapters/better-stack/phone-escalation — the PHONE_CALL implementation of phase 33d's `AlertPort`,
 * plus the `SEC-253` delivery-failure escalation (phase 33e §2.2, §3).
 *
 * canon §3: this is the ONLY file in the repository that names Better Stack. It is a FACTORY taking
 * its credentials as arguments — the CONSOLE is a separate deployable with its own env parse, so it
 * supplies `token`/`phone`, never `@repo/env`.
 *
 * One `fetch` (no SDK, like `adapters/resend`) against Better Stack's Incidents endpoint with
 * `call: true`, which rings the on-call phone (`ADMIN_ALERT_PHONE`). A phone call carries no body,
 * so there is nothing to render — just a one-line `summary` naming what happened. The ADAPTER OBEYS
 * `core/alerts/policy.ts`; it does not DECIDE who is called. The RESOLVER routes a `PHONE_CALL`-
 * channel row here (policy: exactly `NEW_DEVICE_SIGNIN` / `RECOVERY_CODE_USED` / `KILL_SWITCH_USED` /
 * `FAILED_ADMIN_LOGIN_BURST`), and the dispatcher hands a persistent EMAIL failure to `escalate`.
 *
 * **Note (canon §3, same posture as the Resend adapter):** no real Better Stack account
 * exists, so the exact on-call routing (which number an incident pages) is Better-Stack-side config;
 * `phone` is carried in the request so the intent is explicit and a fake `fetch` can assert it.
 * Delivery THROWS on failure so `alert/dispatch` (33d) retries; it NEVER rolls back the mutation.
 */

const API_URL = 'https://uptime.betterstack.com/api/v2/incidents';
const CALL_TIMEOUT_MS = 5000;

export type PhoneEscalationConfig = {
  /** `BETTER_STACK_ALERT_TOKEN` — the API token. */
  readonly token: string;
  /** `ADMIN_ALERT_PHONE` — the number the incident pages. Carried in the request, not decided here. */
  readonly phone: string;
  /** Injectable so a spec asserts the request without a real Better Stack account. */
  readonly fetchImpl?: typeof fetch;
};

/** False on the honest UNCONFIGURED defaults — the channel resolver then uses the dev sink instead. */
export function isPhoneEscalationConfigured(config: Pick<PhoneEscalationConfig, 'token' | 'phone'>): boolean {
  return (
    config.token !== 'unconfigured' &&
    config.phone !== 'unconfigured' &&
    config.token.length > 0 &&
    config.phone.length > 0
  );
}

/** A one-line page summary per type — a call has no body, so this is all the owner hears read out. */
function phoneSummary(type: AlertType): string {
  switch (type) {
    case 'NEW_DEVICE_SIGNIN':
      return 'A new device signed in to your studio.';
    case 'RECOVERY_CODE_USED':
      return 'A recovery code was used to sign in.';
    case 'KILL_SWITCH_USED':
      return 'The kill switch was used — the console is locked or released.';
    case 'FAILED_ADMIN_LOGIN_BURST':
      return 'Repeated failed admin sign-ins on your studio.';
    default:
      return `A ${type} alert on your studio.`;
  }
}

/**
 * ONE POST that pages the phone. THROWS on a non-ok response so the dispatcher retries (33d). Shared
 * by `deliver` (a `PHONE_CALL` row) and the `SEC-253` escalation (a persistent EMAIL failure).
 */
export async function pageByPhone(
  config: PhoneEscalationConfig,
  incident: { readonly name: string; readonly summary: string },
): Promise<void> {
  const doFetch = config.fetchImpl ?? fetch;
  const response = await doFetch(API_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.token}`,
      'Content-Type': 'application/json',
    },
    // `call: true` rings the on-call phone; `phone` names the number to reach. No message body —
    // a call is a page, not a letter. No unsubscribe, no marketing: this is an operational alert.
    body: JSON.stringify({ name: incident.name, summary: incident.summary, call: true, phone: config.phone }),
    signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`alert phone call failed: HTTP ${response.status}`);
}

/** The `PHONE_CALL` channel: page the phone with a one-line summary of the event. */
export function createPhoneEscalationPort(config: PhoneEscalationConfig): AlertPort {
  return {
    async deliver(event: AlertDeliveryEvent): Promise<void> {
      await pageByPhone(config, { name: `bua alert: ${event.type}`, summary: phoneSummary(event.type) });
    },
  };
}
