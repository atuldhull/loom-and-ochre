import 'server-only';

import type { AlertDeliveryEvent, AlertPort } from '@repo/core/alerts';

/**
 * apps/console/src/server/alert-dispatch — the DELIVERY of `AlertEvent` rows (phase 33d §2.6).
 *
 * **There is no Inngest infrastructure on disk** (`adapters/inngest`, `jobs/` — none exist), so
 * this is a PLAIN idempotent function rather than an `inngest.createFunction('alert/dispatch')`.
 * The Inngest scheduling wrapper (the cron/event trigger that calls this every minute, with
 * Inngest's own step-level retry and exactly-once keying) is deferred for now —
 * the delivery LOGIC, the idempotency and the escalation all live here and are fully tested; only
 * the trigger is missing, and it is a thin wrapper.
 *
 * The two invariants that matter (`SEC-253`, canon §6): a persistent delivery failure ESCALATES
 * after the retries are exhausted, and **a failed send NEVER rolls back the mutation that wrote the
 * row** — the row simply stays `sentAt = null` and a later run retries it. Emission is post-commit;
 * a committed price change is never un-done because an email bounced.
 */

/** `SEC-253` — a persistent failure is raised to the maintainer (Better Stack is 33e; injected). */
export type AlertEscalatePort = (event: AlertDeliveryEvent, error: unknown) => Promise<void>;

export type AlertDispatchDeps = {
  readonly port: AlertPort;
  /** Idempotent stamp — returns whether THIS call stamped the row (see the repo). */
  readonly markSent: (alertEventId: string, at: Date) => Promise<boolean>;
  readonly escalate: AlertEscalatePort;
  readonly now: () => Date;
  /** Retries before escalation. Default 3 (`alert/dispatch` is "retried three times", AC-6). */
  readonly maxAttempts?: number;
};

export type DispatchOutcome = 'SENT' | 'FAILED';

/**
 * Deliver ONE pending event, with retry. On the first success, stamp `sentAt` once and return
 * `SENT`. If every attempt throws, ESCALATE and return `FAILED` — the row is left pending (never
 * deleted, never rolled back). Idempotency across runs is the queue's job: a stamped row is not in
 * `listPending`, so it is never re-delivered.
 */
export async function dispatchAlert(
  event: AlertDeliveryEvent,
  deps: AlertDispatchDeps,
): Promise<DispatchOutcome> {
  const attempts = deps.maxAttempts ?? 3;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await deps.port.deliver(event, event.channel);
      await deps.markSent(event.alertEventId, deps.now());
      return 'SENT';
    } catch (error) {
      lastError = error;
    }
  }

  // SEC-253 — exhausted. Raise it; do NOT throw past here (a failed send must not surface as an
  // error that could roll back the caller's committed work).
  await deps.escalate(event, lastError);
  return 'FAILED';
}

/**
 * Drain a batch of pending events. Idempotent at the batch level — the caller reads only
 * `sentAt IS NULL` rows, so a re-run never re-delivers a sent one. One failure never stops the rest.
 */
export async function dispatchPendingAlerts(
  events: readonly AlertDeliveryEvent[],
  deps: AlertDispatchDeps,
): Promise<{ readonly sent: number; readonly failed: number }> {
  let sent = 0;
  let failed = 0;
  for (const event of events) {
    if ((await dispatchAlert(event, deps)) === 'SENT') sent += 1;
    else failed += 1;
  }
  return { sent, failed };
}

/** Map a stored `AlertEvent` row to what a channel needs to deliver it. */
export function toDeliveryEvent(record: {
  readonly id: string;
  readonly type: AlertDeliveryEvent['type'];
  readonly channel: AlertDeliveryEvent['channel'];
  readonly payloadJson: unknown;
  readonly createdAt: Date;
}): AlertDeliveryEvent {
  return {
    alertEventId: record.id,
    type: record.type,
    channel: record.channel,
    payloadJson: record.payloadJson,
    createdAt: record.createdAt,
  };
}
