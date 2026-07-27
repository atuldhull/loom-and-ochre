import { newId } from '@repo/core';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { publishScheduledProduct } from '../../apps/console/src/jobs/publish-scheduled-product';
import { consoleDatabase } from '../../apps/console/src/server/database';
import { makeProductFixture } from '../db/helpers/product-fixture';

/**
 * Phase 35d §6 — `jobs/publish-scheduled-product`, real Postgres. Criteria 6, 7, 8:
 *  - a scheduled, gate-passing Product PUBLISHES on time, audited as a SYSTEM mutation;
 *  - the HERO deleted AFTER scheduling ⇒ back to DRAFT + an AuditLog row + an AlertEvent, NOT
 *    published (the fire-time re-gate is the net);
 *  - a second run of the same key is a no-op (no double-publish, no second ledger/alert row).
 *
 * These rows COMMIT (the job's whole point is a durable transaction), so each product graph is
 * cleaned up by `fixture.cleanup()` and the committed `AlertEvent` by `entityId` in `afterEach`;
 * `AuditLog` is immutable and isolates by the fresh per-test Product id.
 */

const FORTY_WORDS = Array.from({ length: 45 }, () => 'handmade').join(' ');
const dbu = consoleDatabase.dbUnpooled;

let cleanups: Array<() => Promise<void>>;
let alertEntityIds: string[];

beforeEach(() => {
  cleanups = [];
  alertEntityIds = [];
});

afterEach(async () => {
  for (const entityId of alertEntityIds) {
    try {
      await dbu.execute(sql`DELETE FROM "AlertEvent" WHERE "entityId" = ${entityId}`);
    } catch {
      // best-effort
    }
  }
  for (const cleanup of cleanups.reverse()) {
    try {
      await cleanup();
    } catch {
      // best-effort
    }
  }
});

afterAll(async () => {
  await consoleDatabase.pools.pool.end();
  await consoleDatabase.pools.poolUnpooled.end();
});

async function addMedia(productId: string, role: string, altText: string, position: number): Promise<void> {
  const id = newId();
  await dbu.execute(sql`
    INSERT INTO "Media" ("id", "cloudinaryPublicId", "ownerType", "ownerId", "role", "altText",
      "width", "height", "position", "isVideo")
    VALUES (${id}, ${`bua/test/${id}`}, 'PRODUCT', ${productId}, CAST(${role} AS "media_role"),
      ${altText}, 1600, 2000, ${position}, false)
  `);
}

async function addTag(productId: string, type: string): Promise<void> {
  const tagId = newId();
  // A FULLY unique slug per tag: UUIDv7 ids created within ~65 s share their first hex chars, so a
  // `productId.slice(0, 8)` suffix collides across parallel test files on `uq_tag_type_slug`.
  await dbu.execute(sql`
    INSERT INTO "Tag" ("id", "type", "slug", "label", "isDerived")
    VALUES (${tagId}, CAST(${type} AS "tag_type"), ${`test-${type}-${tagId}`}, ${`Test ${type}`}, false)
  `);
  await dbu.execute(sql`INSERT INTO "ProductTag" ("productId", "tagId") VALUES (${productId}, ${tagId})`);
  cleanups.push(async () => {
    await dbu.execute(sql`DELETE FROM "ProductTag" WHERE "tagId" = ${tagId}`);
    await dbu.execute(sql`DELETE FROM "Tag" WHERE "id" = ${tagId}`);
  });
}

/** A complete painting, SCHEDULED at `publishedAt`. Returns the id and the exact instant. */
async function makeScheduledPainting(): Promise<{ productId: string; publishedAt: Date }> {
  const fixture = await makeProductFixture({ status: 'DRAFT', availabilityType: 'ONE_OF_A_KIND' });
  cleanups.push(() => fixture.cleanup());
  const productId = fixture.ids.productId;
  await addTag(productId, 'material');
  await addTag(productId, 'technique');
  await addTag(productId, 'colour-family');
  await addTag(productId, 'size-class');
  await addMedia(productId, 'HERO', 'A hand-dyed indigo field under a low winter sun over cotton', 1);
  await addMedia(productId, 'TEXTURE_MACRO', 'A close-up of the raised dye lines across the woven cloth', 2);
  await addMedia(productId, 'IN_ROOM_AT_SCALE', 'The framed piece hung above a low wooden bench in daylight', 3);
  cleanups.push(async () => {
    await dbu.execute(sql`DELETE FROM "Media" WHERE "ownerType" = 'PRODUCT' AND "ownerId" = ${productId}`);
  });
  alertEntityIds.push(productId);

  const publishedAt = new Date(Date.now() - 1000); // the fire moment has just arrived
  await dbu.execute(sql`
    UPDATE "Product" SET
      "status" = 'SCHEDULED',
      "publishedAt" = ${publishedAt},
      "descriptionHtml" = ${`<p>${FORTY_WORDS}</p>`},
      "storyHtml" = ${`<p>${FORTY_WORDS}</p>`}
    WHERE "id" = ${productId}
  `);
  return { productId, publishedAt };
}

async function statusOf(productId: string): Promise<string> {
  const rows = await consoleDatabase.db.execute(sql`SELECT "status" FROM "Product" WHERE "id" = ${productId}`);
  return (rows.rows[0] as { status: string }).status;
}

async function auditCount(productId: string): Promise<number> {
  const rows = await consoleDatabase.db.execute(
    sql`SELECT count(*)::int AS n FROM "AuditLog" WHERE "action" = 'product.publishScheduled' AND "entityId" = ${productId}`,
  );
  return Number((rows.rows[0] as { n: number }).n);
}

async function alertCount(productId: string): Promise<number> {
  const rows = await consoleDatabase.db.execute(
    sql`SELECT count(*)::int AS n FROM "AlertEvent" WHERE "entityId" = ${productId}`,
  );
  return Number((rows.rows[0] as { n: number }).n);
}

describe('publish-scheduled-product — publishes on time (criterion 6)', () => {
  it('a gate-passing SCHEDULED Product is PUBLISHED, audited, and revalidated', async () => {
    const { productId, publishedAt } = await makeScheduledPainting();
    const revalidated: Array<{ productId: string; slug: string }> = [];

    const outcome = await publishScheduledProduct(
      { productId, publishedAt },
      { revalidate: (input) => void revalidated.push(input) },
    );

    expect(outcome.result).toBe('PUBLISHED');
    expect(await statusOf(productId)).toBe('PUBLISHED');
    expect(await auditCount(productId)).toBe(1);
    expect(revalidated).toHaveLength(1);
    expect(revalidated[0]?.productId).toBe(productId);
    expect(typeof revalidated[0]?.slug).toBe('string');
  });
});

describe('publish-scheduled-product — the fire-time gate is the net (criterion 7)', () => {
  it('the HERO deleted after scheduling ⇒ back to DRAFT, AuditLog + AlertEvent, NOT published', async () => {
    const { productId, publishedAt } = await makeScheduledPainting();

    // The only photograph is deleted an hour before the drop. Scheduling-time state said "ready";
    // the fire-time re-gate must catch it.
    await dbu.execute(
      sql`DELETE FROM "Media" WHERE "ownerType" = 'PRODUCT' AND "ownerId" = ${productId} AND "role" = 'HERO'`,
    );

    const outcome = await publishScheduledProduct({ productId, publishedAt });

    expect(outcome.result).toBe('BLOCKED');
    expect(await statusOf(productId)).toBe('DRAFT');
    expect(await auditCount(productId)).toBe(1);
    expect(await alertCount(productId)).toBe(1);

    const alert = await consoleDatabase.db.execute(
      sql`SELECT "type", "channel", "payloadJson", "sentAt" FROM "AlertEvent" WHERE "entityId" = ${productId} LIMIT 1`,
    );
    const row = alert.rows[0] as {
      type: string;
      channel: string;
      payloadJson: { reason?: string };
      sentAt: string | null;
    };
    expect(row.channel).toBe('EMAIL');
    expect(row.payloadJson.reason).toBe('SCHEDULED_PUBLISH_GATE_FAILED');
    expect(row.sentAt).toBeNull(); // a row is not a message — phase 33 delivers it
  });
});

describe('publish-scheduled-product — idempotent and keyed (criterion 8)', () => {
  it('a second run of the same key writes nothing new and does not double-publish', async () => {
    const { productId, publishedAt } = await makeScheduledPainting();
    const revalidated: Array<{ productId: string; slug: string }> = [];
    const deps = { revalidate: (input: { productId: string; slug: string }) => void revalidated.push(input) };

    const first = await publishScheduledProduct({ productId, publishedAt }, deps);
    expect(first.result).toBe('PUBLISHED');

    const second = await publishScheduledProduct({ productId, publishedAt }, deps);
    expect(second.result).toBe('SKIPPED');

    expect(await statusOf(productId)).toBe('PUBLISHED');
    expect(await auditCount(productId)).toBe(1); // no second ledger row
    expect(revalidated).toHaveLength(1); // no second revalidation
  });
});
