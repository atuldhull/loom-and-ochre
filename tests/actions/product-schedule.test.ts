import { newId } from '@repo/core';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { scheduleProductAction } from '../../apps/console/src/actions/product';
import { env } from '../../apps/console/src/env';
import { consoleDatabase } from '../../apps/console/src/server/database';
import { makeProductFixture } from '../db/helpers/product-fixture';
import {
  closeConsolePools,
  cookieHeader,
  deleteAdminFixtures,
  insertAdminCredentials,
  insertAdminSession,
  insertAdminUser,
} from '../console/helpers/admin-session-fixtures';

/**
 * Phase 35d §6 — `product.schedule`, real Postgres, client hostile. Criterion 9: a past
 * `publishedAt` is refused, and a Product whose gate fails NOW is refused and stays DRAFT. Plus the
 * happy path (a complete Product goes `SCHEDULED` with its chosen `publishedAt`).
 */

const USER_AGENT = 'ProductScheduleTest/1.0';
const FORTY_WORDS = Array.from({ length: 45 }, () => 'handmade').join(' ');
const dbu = consoleDatabase.dbUnpooled;

let adminUserId: string;
let clientIp: string;
let cleanups: Array<() => Promise<void>>;

beforeEach(async () => {
  adminUserId = await insertAdminUser({ isActive: true });
  clientIp = `203.0.113.${Math.floor(Math.random() * 200) + 1}-${adminUserId.slice(0, 8)}`;
  cleanups = [];
});

afterEach(async () => {
  for (const cleanup of cleanups.reverse()) {
    try {
      await cleanup();
    } catch {
      // best-effort
    }
  }
  await deleteAdminFixtures(adminUserId);
});

afterAll(async () => {
  await closeConsolePools();
});

async function session(): Promise<string> {
  await insertAdminCredentials(adminUserId, 2);
  await consoleDatabase.db.execute(
    sql`UPDATE "AdminUser" SET "recoveryCodesAcknowledgedAt" = now() WHERE "id" = ${adminUserId}`,
  );
  const { rawToken } = await insertAdminSession({
    adminUserId,
    factorsJson: { google: true, passkey: true, stepUpAt: {} },
    ip: clientIp,
    userAgent: USER_AGENT,
  });
  return rawToken;
}

function requestFor(rawToken: string) {
  return { origin: env.ADMIN_ORIGIN, cookieHeader: cookieHeader(rawToken), ip: clientIp, userAgent: USER_AGENT };
}

async function statusOf(productId: string): Promise<string> {
  const rows = await consoleDatabase.db.execute(sql`SELECT "status" FROM "Product" WHERE "id" = ${productId}`);
  return (rows.rows[0] as { status: string }).status;
}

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
  const slug = `test-${type}-${tagId}`;
  await dbu.execute(sql`
    INSERT INTO "Tag" ("id", "type", "slug", "label", "isDerived")
    VALUES (${tagId}, CAST(${type} AS "tag_type"), ${slug}, ${`Test ${type}`}, false)
  `);
  await dbu.execute(sql`INSERT INTO "ProductTag" ("productId", "tagId") VALUES (${productId}, ${tagId})`);
  cleanups.push(async () => {
    await dbu.execute(sql`DELETE FROM "ProductTag" WHERE "tagId" = ${tagId}`);
    await dbu.execute(sql`DELETE FROM "Tag" WHERE "id" = ${tagId}`);
  });
}

/** A complete, publishable NON-TOY painting (DRAFT, version 1). */
async function makeCompletePainting(): Promise<{ productId: string }> {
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
  await dbu.execute(sql`
    UPDATE "Product" SET "descriptionHtml" = ${`<p>${FORTY_WORDS}</p>`}, "storyHtml" = ${`<p>${FORTY_WORDS}</p>`}
    WHERE "id" = ${productId}
  `);
  cleanups.push(async () => {
    await dbu.execute(sql`DELETE FROM "Media" WHERE "ownerType" = 'PRODUCT' AND "ownerId" = ${productId}`);
  });
  return { productId };
}

const IN_THE_FUTURE = () => new Date(Date.now() + 90 * 60_000).toISOString(); // 90 minutes out
const IN_THE_PAST = () => new Date(Date.now() - 60 * 60_000).toISOString(); // an hour ago

describe('product.schedule — a complete Product goes SCHEDULED at its chosen time', () => {
  it('sets status SCHEDULED and stamps publishedAt, audited', async () => {
    const { productId } = await makeCompletePainting();
    const rawToken = await session();
    const when = IN_THE_FUTURE();

    const result = await scheduleProductAction(
      { productId, expectedVersion: 1, idempotencyKey: `sch-${productId}`, publishedAt: when },
      requestFor(rawToken),
    );

    expect(result.ok).toBe(true);
    expect(await statusOf(productId)).toBe('SCHEDULED');

    const rows = await consoleDatabase.db.execute(
      sql`SELECT "publishedAt" FROM "Product" WHERE "id" = ${productId}`,
    );
    const publishedAt = (rows.rows[0] as { publishedAt: Date | string }).publishedAt;
    expect(new Date(publishedAt).getTime()).toBe(new Date(when).getTime());

    const audit = await consoleDatabase.db.execute(
      sql`SELECT count(*)::int AS n FROM "AuditLog" WHERE "action" = 'product.schedule' AND "entityId" = ${productId}`,
    );
    expect(Number((audit.rows[0] as { n: number }).n)).toBe(1);
  });
});

describe('product.schedule — a past publishedAt is refused (criterion 9)', () => {
  it('refuses PUBLISH_DATE_IN_PAST and does not move the Product', async () => {
    const fixture = await makeProductFixture({ status: 'DRAFT', availabilityType: 'ONE_OF_A_KIND' });
    cleanups.push(() => fixture.cleanup());
    const rawToken = await session();

    const result = await scheduleProductAction(
      { productId: fixture.ids.productId, expectedVersion: 1, idempotencyKey: `sch-${fixture.ids.productId}`, publishedAt: IN_THE_PAST() },
      requestFor(rawToken),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('PUBLISH_DATE_IN_PAST');
    expect(await statusOf(fixture.ids.productId)).toBe('DRAFT');
  });
});

describe('product.schedule — a Product whose gate fails NOW stays DRAFT (criterion 9)', () => {
  it('refuses PUBLISH_GATE_FAILED and the Product stays DRAFT', async () => {
    // A bare fixture: valid graph, but no media / tags / description ⇒ the publish gate fails.
    const fixture = await makeProductFixture({ status: 'DRAFT', availabilityType: 'ONE_OF_A_KIND' });
    cleanups.push(() => fixture.cleanup());
    const rawToken = await session();

    const result = await scheduleProductAction(
      { productId: fixture.ids.productId, expectedVersion: 1, idempotencyKey: `sch-${fixture.ids.productId}`, publishedAt: IN_THE_FUTURE() },
      requestFor(rawToken),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('PUBLISH_GATE_FAILED');
    expect(await statusOf(fixture.ids.productId)).toBe('DRAFT');
  });
});
