import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { newId } from '@repo/core';
import type { AlertDeliveryEvent } from '@repo/core/alerts';
import { createDevAlertSink } from '@repo/adapter-local/alert-sink';
import { createAlertEventStore } from '@repo/db/repositories/alert-event';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { dispatchAlert, toDeliveryEvent } from '../../apps/console/src/server/alert-dispatch';
import { consoleDatabase } from '../../apps/console/src/server/database';
import { closeConsolePools } from '../console/helpers/admin-session-fixtures';

/**
 * Phase 33d §2.6 — the dispatcher (a plain keyed function; no Inngest on disk). Unit tests pin the
 * idempotency, retry and SEC-253 escalation with spies; one integration test (real Postgres + the
 * dev sink) measures the ≤60 s path and proves the row is stamped `sentAt` exactly once.
 */

afterAll(async () => {
  await closeConsolePools();
});

const EVENT: AlertDeliveryEvent = {
  alertEventId: 'evt-1',
  type: 'PRICE_CHANGE',
  channel: 'EMAIL',
  payloadJson: {},
  createdAt: new Date('2026-07-25T09:00:00.000Z'),
};

const NOW = () => new Date('2026-07-25T09:00:05.000Z');

describe('dispatchAlert — idempotency, retry, escalation (unit)', () => {
  it('delivers once and stamps sentAt once on success', async () => {
    const deliver = vi.fn().mockResolvedValue(undefined);
    const markSent = vi.fn().mockResolvedValue(true);
    const escalate = vi.fn().mockResolvedValue(undefined);

    const outcome = await dispatchAlert(EVENT, { port: { deliver }, markSent, escalate, now: NOW });
    expect(outcome).toBe('SENT');
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(markSent).toHaveBeenCalledTimes(1);
    expect(markSent).toHaveBeenCalledWith('evt-1', NOW());
    expect(escalate).not.toHaveBeenCalled();
  });

  it('retries a transient failure and still delivers exactly once (the successful attempt)', async () => {
    const deliver = vi
      .fn()
      .mockRejectedValueOnce(new Error('transient'))
      .mockRejectedValueOnce(new Error('transient'))
      .mockResolvedValue(undefined);
    const markSent = vi.fn().mockResolvedValue(true);
    const escalate = vi.fn().mockResolvedValue(undefined);

    const outcome = await dispatchAlert(EVENT, { port: { deliver }, markSent, escalate, now: NOW, maxAttempts: 3 });
    expect(outcome).toBe('SENT');
    expect(deliver).toHaveBeenCalledTimes(3); // two failures, one success
    expect(markSent).toHaveBeenCalledTimes(1); // stamped once, on the success
    expect(escalate).not.toHaveBeenCalled();
  });

  it('a persistent failure ESCALATES (SEC-253), never stamps sentAt, and never throws', async () => {
    const deliver = vi.fn().mockRejectedValue(new Error('down'));
    const markSent = vi.fn().mockResolvedValue(true);
    const escalate = vi.fn().mockResolvedValue(undefined);

    const outcome = await dispatchAlert(EVENT, { port: { deliver }, markSent, escalate, now: NOW, maxAttempts: 3 });
    expect(outcome).toBe('FAILED');
    expect(deliver).toHaveBeenCalledTimes(3);
    expect(markSent).not.toHaveBeenCalled(); // the row stays pending, never rolled back
    expect(escalate).toHaveBeenCalledTimes(1);
  });
});

describe('dispatchAlert — the measured ≤60 s path (real Postgres + dev sink)', () => {
  it('delivers a pending AlertEvent, stamps sentAt within 60 s, and logs one line', async () => {
    const entityId = newId();
    const logPath = join(tmpdir(), `dev-alerts-${entityId}.log`);
    const store = createAlertEventStore(consoleDatabase.db);

    try {
      await store.insert({ type: 'PRICE_CHANGE', channel: 'EMAIL', entityId, payloadJson: { n: 1 } });

      // Find the row this test just wrote (isolated by its unique entityId).
      const before = await consoleDatabase.db.execute(
        sql`SELECT "id", "createdAt", "sentAt" FROM "AlertEvent" WHERE "entityId" = ${entityId} LIMIT 1`,
      );
      const row = (before.rows as unknown as readonly { id: string; createdAt: string | Date; sentAt: unknown }[])[0]!;
      expect(row.sentAt).toBeNull();

      const event = toDeliveryEvent({
        id: row.id,
        type: 'PRICE_CHANGE',
        channel: 'EMAIL',
        payloadJson: { n: 1 },
        createdAt: row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt),
      });

      const outcome = await dispatchAlert(event, {
        port: createDevAlertSink(logPath),
        markSent: (id, at) => store.markSent(id, at),
        escalate: () => Promise.resolve(),
        now: () => new Date(),
      });
      expect(outcome).toBe('SENT');

      // sentAt is now set, and within 60 s of createdAt (measured, not asserted by faith).
      const after = await consoleDatabase.db.execute(
        sql`SELECT "createdAt", "sentAt" FROM "AlertEvent" WHERE "entityId" = ${entityId} LIMIT 1`,
      );
      const stamped = (after.rows as unknown as readonly { createdAt: string | Date; sentAt: string | Date | null }[])[0]!;
      expect(stamped.sentAt).not.toBeNull();
      const createdMs = new Date(stamped.createdAt).getTime();
      const sentMs = new Date(stamped.sentAt as string | Date).getTime();
      expect(sentMs - createdMs).toBeLessThanOrEqual(60_000);

      // The dev sink wrote exactly one JSON line for this delivery, carrying both instants.
      const lines = readFileSync(logPath, 'utf8').trim().split('\n').filter(Boolean);
      expect(lines).toHaveLength(1);
      const logged = JSON.parse(lines[0]!) as { alertEventId: string; type: string; channel: string; sentAt: string };
      expect(logged.alertEventId).toBe(row.id);
      expect(logged.type).toBe('PRICE_CHANGE');
      expect(logged.channel).toBe('EMAIL');
    } finally {
      rmSync(logPath, { force: true });
    }
  });
});
