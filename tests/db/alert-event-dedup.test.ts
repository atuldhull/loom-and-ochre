import { newId } from '@repo/core';
import { dbUnpooled, pools } from '@repo/db';
import { createAlertEventStore } from '@repo/db/repositories/alert-event';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

/**
 * Phase 33d §2.3 AC-4 — SEC-252 dedup, proven at the DATABASE, not only in code (real Postgres).
 * Two identical `(type, entityId, channel, minute)` emissions collapse to ONE row via the partial
 * unique index on `dedupeKey` + `ON CONFLICT DO NOTHING`. A fixed injected clock pins both writes to
 * one minute without racing a real boundary.
 */

const entityIds: string[] = [];

afterEach(async () => {
  for (const id of entityIds.splice(0)) {
    await dbUnpooled.execute(sql`DELETE FROM "AlertEvent" WHERE "entityId" = ${id}`);
  }
});

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

async function countFor(entityId: string): Promise<number> {
  const result = await dbUnpooled.execute(
    sql`SELECT count(*)::int AS n FROM "AlertEvent" WHERE "entityId" = ${entityId}`,
  );
  return Number((result.rows as unknown as readonly { n: number }[])[0]?.n);
}

describe('AlertEvent dedup (SEC-252, at the database)', () => {
  it('two identical emissions in the same minute collapse to one row', async () => {
    const entityId = newId();
    entityIds.push(entityId);
    const at = new Date('2026-07-25T09:30:15.000Z');
    const store = createAlertEventStore(dbUnpooled, () => at);

    await store.insert({ type: 'PRICE_CHANGE', channel: 'EMAIL', entityId, payloadJson: { n: 1 } });
    await store.insert({ type: 'PRICE_CHANGE', channel: 'EMAIL', entityId, payloadJson: { n: 2 } });

    expect(await countFor(entityId)).toBe(1);
  });

  it('the same alert on two channels is two rows (channel is in the key — 31d survives)', async () => {
    const entityId = newId();
    entityIds.push(entityId);
    const at = new Date('2026-07-25T09:30:15.000Z');
    const store = createAlertEventStore(dbUnpooled, () => at);

    await store.insert({ type: 'RECOVERY_CODE_USED', channel: 'EMAIL', entityId, payloadJson: {} });
    await store.insert({ type: 'RECOVERY_CODE_USED', channel: 'PHONE_CALL', entityId, payloadJson: {} });

    expect(await countFor(entityId)).toBe(2);
  });

  it('a later minute is a new row', async () => {
    const entityId = newId();
    entityIds.push(entityId);
    let at = new Date('2026-07-25T09:30:15.000Z');
    const store = createAlertEventStore(dbUnpooled, () => at);

    await store.insert({ type: 'DELETION', channel: 'EMAIL', entityId, payloadJson: {} });
    at = new Date('2026-07-25T09:31:15.000Z'); // next minute
    await store.insert({ type: 'DELETION', channel: 'EMAIL', entityId, payloadJson: {} });

    expect(await countFor(entityId)).toBe(2);
  });
});
