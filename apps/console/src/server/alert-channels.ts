import 'server-only';

import { createDevAlertSink } from '@repo/adapter-local/alert-sink';
import {
  createPhoneEscalationPort,
  isPhoneEscalationConfigured,
  pageByPhone,
} from '@repo/adapter-better-stack/phone-escalation';
import { createAlertEmailPort, isAlertEmailConfigured } from '@repo/adapter-resend/alert-email';
import type { AlertChannel, AlertDeliveryEvent, AlertPort } from '@repo/core/alerts';
import { createAlertEventStore } from '@repo/db/repositories/alert-event';
import { findLatestForAlert } from '@repo/db/repositories/audit';
import { readVariantProductLabel } from '@repo/db/repositories/variant-price';
import path from 'node:path';

import { env } from '../env';
import { createAlertComposer } from './alert-compose';
import { mintLockUrl } from './lock-link';
import { dispatchAlert, toDeliveryEvent, type AlertEscalatePort } from './alert-dispatch';
import { consoleDatabase } from './database';

/**
 * apps/console/src/server/alert-channels — the channel RESOLVER and the thin dispatch loop that
 * finally wires phase 33d's dispatcher to phase 33e's real channels (33e §3, closes 33e).
 *
 * `core/` describes delivery as one `AlertPort` and never learns a vendor's name (canon §3); the
 * NAMES live in `adapters/` and the CHOICE lives HERE, on the console origin, bound to the console's
 * own env parse. A channel maps to its adapter — `EMAIL` → Resend, `PHONE_CALL` → Better Stack —
 * and **an UNCONFIGURED channel falls back to the DEV SINK** (`.dev-alerts.log`), the same honest
 * "no vendor yet" posture `email-port.ts` takes: the pipeline still runs and is measurable, it just
 * writes to disk until a real account exists.
 *
 * `SEC-253`: a persistent EMAIL failure ESCALATES to the phone (Better Stack), and the escalation is
 * best-effort — it NEVER throws past the dispatcher, because a bounced alert must never surface as an
 * error that could roll back the committed mutation that wrote the row.
 *
 * The per-minute Inngest trigger that calls `runAlertDispatch` is DEFERRED and flagged (as in
 * `alert-dispatch.ts`): the delivery LOGIC, the resolution and the escalation are all here and
 * tested; only the cron wrapper is missing, and it is thin.
 */

/** Where the dev-sink fallback writes when a channel has no real vendor. One stable path. */
const DEV_SINK_LOG = path.join(process.cwd(), '.dev-alerts.log');

const emailCredentials = {
  apiKey: env.RESEND_API_KEY,
  from: env.RESEND_ALERTS_FROM,
  to: env.ADMIN_ALERT_EMAIL,
};

const phoneCredentials = {
  token: env.BETTER_STACK_ALERT_TOKEN,
  phone: env.ADMIN_ALERT_PHONE,
};

/**
 * The ids-only `payloadJson` → the rich `AlertView`, joined from the `AuditLog` row 33c wrote (and
 * the product label) over the console's own database. `null` when the ids no longer resolve — the
 * email adapter then SKIPS the send rather than crash.
 */
const composer = createAlertComposer({
  latestAudit: (entityType, entityId) => findLatestForAlert(consoleDatabase.db, { entityType, entityId }),
  productLabelByVariant: (variantId) => readVariantProductLabel(consoleDatabase.db, variantId),
});

/** The dev-sink fallback, shared by every unconfigured channel and by the last-resort escalation. */
function devSink(): AlertPort {
  return createDevAlertSink(DEV_SINK_LOG);
}

/**
 * Resolve one channel to the `AlertPort` that delivers it. Configured ⇒ the real adapter; otherwise
 * the dev sink. The vendor's name never leaves this file — a caller only ever sees an `AlertPort`.
 */
export function resolveChannel(channel: AlertChannel): AlertPort {
  if (channel === 'EMAIL') {
    if (!isAlertEmailConfigured(emailCredentials)) return devSink();
    return createAlertEmailPort({
      ...emailCredentials,
      adminBaseUrl: env.ADMIN_ORIGIN,
      compose: (event: AlertDeliveryEvent) => composer(event),
      // Phase 33g — the ONE credential-bearing link (SEC-241), minted per alert at delivery.
      mintLockUrl: (alertEventId: string) => mintLockUrl(alertEventId),
    });
  }
  // PHONE_CALL — the on-call page.
  if (!isPhoneEscalationConfigured(phoneCredentials)) return devSink();
  return createPhoneEscalationPort(phoneCredentials);
}

/**
 * `SEC-253` — a persistent EMAIL failure pages the phone. Best-effort and never throws: if Better
 * Stack is unconfigured or itself down, the escalation is recorded to the dev sink instead, so a
 * failure is never silently lost and never propagates back into the caller's committed work.
 */
export const escalateToPhone: AlertEscalatePort = async (event, error) => {
  const detail = error instanceof Error ? error.message : 'unknown error';
  try {
    if (isPhoneEscalationConfigured(phoneCredentials)) {
      await pageByPhone(phoneCredentials, {
        name: `bua alert delivery FAILED: ${event.type}`,
        summary: `An owner alert (${event.type}) could not be delivered after retries: ${detail}.`,
      });
      return;
    }
    await devSink().deliver(event, 'PHONE_CALL');
  } catch {
    // The escalation itself failed. Last resort: the AuditLog and the still-pending AlertEvent row
    // both remain, and a later dispatch run retries the original. Never throw from here.
  }
};

/**
 * Drain the pending `AlertEvent` queue: read the unsent rows OLDEST-first, resolve each to its
 * channel's port, and dispatch (retried, idempotent, escalating). Resolution is PER ROW because two
 * rows of the same alert ride different channels (`EMAIL` and `PHONE_CALL` are two rows). Returns the
 * counts. This is what the deferred per-minute trigger calls.
 */
export async function runAlertDispatch(limit = 100): Promise<{ readonly sent: number; readonly failed: number }> {
  const store = createAlertEventStore(consoleDatabase.db);
  const pending = await store.listPending(limit);

  let sent = 0;
  let failed = 0;
  for (const record of pending) {
    const event = toDeliveryEvent(record);
    const outcome = await dispatchAlert(event, {
      port: resolveChannel(event.channel),
      markSent: (id, at) => store.markSent(id, at),
      escalate: escalateToPhone,
      now: () => new Date(),
    });
    if (outcome === 'SENT') sent += 1;
    else failed += 1;
  }
  return { sent, failed };
}
