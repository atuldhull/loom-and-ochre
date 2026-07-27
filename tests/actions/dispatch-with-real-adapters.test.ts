import { newId } from '@repo/core';
import type { AlertDeliveryEvent, AlertView } from '@repo/core/alerts';
import { createAlertEmailPort } from '@repo/adapter-resend/alert-email';
import { createPhoneEscalationPort } from '@repo/adapter-better-stack/phone-escalation';
import { createAlertEventStore } from '@repo/db/repositories/alert-event';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

import { dispatchAlert, toDeliveryEvent } from '../../apps/console/src/server/alert-dispatch';
import { consoleDatabase } from '../../apps/console/src/server/database';
import { closeConsolePools } from '../console/helpers/admin-session-fixtures';

/**
 * Phase 33e §3 — the dispatcher driving the REAL channel adapters (Resend email, Better Stack phone),
 * with each vendor's `fetch` stubbed. This is the seam the deferred per-minute trigger runs: a pending
 * `AlertEvent` in real Postgres → the adapter → stamped `sentAt` exactly once, within 60 s. It proves
 * the adapter code paths end-to-end (not the resolver's env wiring, which the dev-sink fallback covers).
 */

afterAll(async () => {
  await closeConsolePools();
});

/** A fake `fetch` that counts calls and returns 200 — stands in for Resend / Better Stack. */
function countingFetch(counter: { n: number }) {
  return (() => {
    counter.n += 1;
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ id: 'x' }) } as unknown as Response);
  }) as typeof fetch;
}

const NEW_DEVICE_VIEW: AlertView = { type: 'NEW_DEVICE_SIGNIN', device: 'Safari on iPhone', when: 'just now' };

async function stampedWithin60s(entityId: string): Promise<void> {
  const after = await consoleDatabase.db.execute(
    sql`SELECT "createdAt", "sentAt" FROM "AlertEvent" WHERE "entityId" = ${entityId} LIMIT 1`,
  );
  const row = (after.rows as unknown as readonly { createdAt: string | Date; sentAt: string | Date | null }[])[0]!;
  expect(row.sentAt).not.toBeNull();
  const createdMs = new Date(row.createdAt).getTime();
  const sentMs = new Date(row.sentAt as string | Date).getTime();
  expect(sentMs - createdMs).toBeLessThanOrEqual(60_000);
}

async function loadPending(entityId: string): Promise<AlertDeliveryEvent> {
  const found = await consoleDatabase.db.execute(
    sql`SELECT "id", "type", "channel", "payloadJson", "createdAt" FROM "AlertEvent" WHERE "entityId" = ${entityId} LIMIT 1`,
  );
  const row = (
    found.rows as unknown as readonly {
      id: string;
      type: AlertDeliveryEvent['type'];
      channel: AlertDeliveryEvent['channel'];
      payloadJson: unknown;
      createdAt: string | Date;
    }[]
  )[0]!;
  return toDeliveryEvent({
    id: row.id,
    type: row.type,
    channel: row.channel,
    payloadJson: row.payloadJson,
    createdAt: row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt),
  });
}

describe('dispatch driving the real adapters (vendors stubbed)', () => {
  it('EMAIL: delivers via the Resend adapter, POSTs once, stamps sentAt once within 60 s', async () => {
    const entityId = newId();
    const store = createAlertEventStore(consoleDatabase.db);
    const counter = { n: 0 };

    await store.insert({ type: 'NEW_DEVICE_SIGNIN', channel: 'EMAIL', entityId, payloadJson: { entityId } });
    const event = await loadPending(entityId);

    const port = createAlertEmailPort({
      apiKey: 'test-key',
      from: 'alerts@alerts.example',
      to: 'owner@other-provider.example',
      adminBaseUrl: 'https://console.example',
      compose: () => Promise.resolve(NEW_DEVICE_VIEW),
      fetchImpl: countingFetch(counter),
    });

    const outcome = await dispatchAlert(event, {
      port,
      markSent: (id, at) => store.markSent(id, at),
      escalate: () => Promise.resolve(),
      now: () => new Date(),
    });

    expect(outcome).toBe('SENT');
    expect(counter.n).toBe(1); // exactly one POST to Resend
    await stampedWithin60s(entityId);

    // Idempotent across a re-run: the row is no longer pending, so a second markSent stamps nothing.
    expect(await store.markSent(event.alertEventId, new Date())).toBe(false);
  });

  it('PHONE_CALL: delivers via the Better Stack adapter, pages once, stamps sentAt once within 60 s', async () => {
    const entityId = newId();
    const store = createAlertEventStore(consoleDatabase.db);
    const counter = { n: 0 };

    await store.insert({ type: 'KILL_SWITCH_USED', channel: 'PHONE_CALL', entityId, payloadJson: { entityId } });
    const event = await loadPending(entityId);

    const port = createPhoneEscalationPort({
      token: 'bs-token',
      phone: '+441234567890',
      fetchImpl: countingFetch(counter),
    });

    const outcome = await dispatchAlert(event, {
      port,
      markSent: (id, at) => store.markSent(id, at),
      escalate: () => Promise.resolve(),
      now: () => new Date(),
    });

    expect(outcome).toBe('SENT');
    expect(counter.n).toBe(1); // exactly one page to Better Stack
    await stampedWithin60s(entityId);
  });
});
