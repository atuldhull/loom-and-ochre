import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { softDeleteProduct, updateProduct } from '../../apps/console/src/actions/product';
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
  readAlertRows,
} from '../console/helpers/admin-session-fixtures';

/**
 * Phase 32e §2.3 — the HARD deletion velocity limit (5/hour/actor), against a REAL Postgres.
 * With Upstash unconfigured in this project (the vitest env override), the limiter counts on its
 * Postgres tier (`AdminSignInAttempt`), keyed on the acting AdminUser. Fixtures are DRAFT so the
 * heavy delete churn never touches the published listing other files walk.
 */

const USER_AGENT = 'VelocityTest/1.0';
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
      // best-effort teardown
    }
  }
  await deleteAdminFixtures(adminUserId);
});

afterAll(async () => {
  await closeConsolePools();
});

async function deletionSession(): Promise<string> {
  await insertAdminCredentials(adminUserId, 2);
  await consoleDatabase.db.execute(
    sql`UPDATE "AdminUser" SET "recoveryCodesAcknowledgedAt" = now() WHERE "id" = ${adminUserId}`,
  );
  const { rawToken } = await insertAdminSession({
    adminUserId,
    factorsJson: { google: true, passkey: true, stepUpAt: { DELETION: new Date().toISOString() } },
    ip: clientIp,
    userAgent: USER_AGENT,
  });
  return rawToken;
}

function requestFor(rawToken: string) {
  return {
    origin: env.ADMIN_ORIGIN,
    cookieHeader: cookieHeader(rawToken),
    ip: clientIp,
    userAgent: USER_AGENT,
  };
}

async function seedDraft() {
  const fixture = await makeProductFixture({ status: 'DRAFT' });
  cleanups.push(() => fixture.cleanup());
  return fixture;
}

async function isDeleted(productId: string): Promise<boolean> {
  const result = await consoleDatabase.db.execute(
    sql`SELECT "deletedAt" FROM "Product" WHERE "id" = ${productId}`,
  );
  const row = (result.rows as unknown as readonly { deletedAt: unknown }[])[0];
  return row !== undefined && row.deletedAt !== null;
}

describe('the HARD deletion velocity limit — 5/hour/actor (§24.4.9, AC 8)', () => {
  it('given six product.softDelete calls in one window, when the sixth runs, then at most five succeed and the sixth is blocked DELETION_LIMIT_REACHED with an owner alert', async () => {
    const products = [];
    for (let i = 0; i < 6; i += 1) products.push(await seedDraft());
    const rawToken = await deletionSession();

    const outcomes: boolean[] = [];
    for (let i = 0; i < 5; i += 1) {
      const result = await softDeleteProduct(
        {
          productId: products[i]!.ids.productId,
          expectedVersion: 1,
          idempotencyKey: `del-${products[i]!.ids.productId}`,
          reason: 'Removing this draft.',
          redirect: { mode: 'GONE' },
        },
        requestFor(rawToken),
      );
      outcomes.push(result.ok);
    }

    // Alert count after the five allowed deletions, before the blocked sixth.
    const deletionAlertsBefore = (await readAlertRows(adminUserId)).filter(
      (a) => a.type === 'DELETION',
    ).length;

    const sixth = await softDeleteProduct(
      {
        productId: products[5]!.ids.productId,
        expectedVersion: 1,
        idempotencyKey: `del-${products[5]!.ids.productId}`,
        reason: 'Removing this draft.',
        redirect: { mode: 'GONE' },
      },
      requestFor(rawToken),
    );

    // Exactly the first five succeeded.
    expect(outcomes).toEqual([true, true, true, true, true]);
    // The sixth is HARD-blocked — not a step-up, a block.
    expect(sixth.ok).toBe(false);
    if (!sixth.ok) expect(sixth.code).toBe('DELETION_LIMIT_REACHED');

    // The five are gone; the sixth is NOT (the block wrote no mutation).
    for (let i = 0; i < 5; i += 1) expect(await isDeleted(products[i]!.ids.productId)).toBe(true);
    expect(await isDeleted(products[5]!.ids.productId)).toBe(false);

    // The block raised an owner AlertEvent row (one more DELETION alert than after the fifth).
    const deletionAlertsAfter = (await readAlertRows(adminUserId)).filter(
      (a) => a.type === 'DELETION',
    ).length;
    expect(deletionAlertsAfter).toBe(deletionAlertsBefore + 1);
  });
});

/** A fully-authenticated session with NO step-up — valid for unguarded actions like product.update. */
async function mutationSession(): Promise<string> {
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

async function grantFreshStepUp(): Promise<void> {
  await consoleDatabase.db.execute(
    sql`UPDATE "Session"
        SET "factorsJson" = ${JSON.stringify({ google: true, passkey: true, stepUpAt: { PRICE: new Date().toISOString() } })}::jsonb
        WHERE "subjectId" = ${adminUserId}`,
  );
}

describe('the SOFT mutation velocity limit — 30/minute/session, cleared by a step-up (§24.4.9, AC 9)', () => {
  it('given a session with no fresh step-up, when it makes a 31st mutation in a minute, then it is refused VELOCITY_SOFT_LIMIT — and a fresh step-up lets the same session continue', async () => {
    const product = await seedDraft();
    const rawToken = await mutationSession();

    // 30 lightweight text edits — each bumps the version, none churns the catalogue.
    const results: boolean[] = [];
    for (let i = 1; i <= 30; i += 1) {
      const r = await updateProduct(
        {
          productId: product.ids.productId,
          expectedVersion: i,
          idempotencyKey: `soft-upd-${i}`,
          title: `Title ${i}`,
        },
        requestFor(rawToken),
      );
      if (!r.ok) throw new Error(`update ${i} failed: ${r.code}`);
      results.push(r.ok);
    }
    expect(results.every(Boolean)).toBe(true);

    // The 31st, same minute, still no fresh step-up — a SOFT refusal, not a block.
    const thirtyFirst = await updateProduct(
      { productId: product.ids.productId, expectedVersion: 31, idempotencyKey: 'soft-upd-31', title: 'Title 31' },
      requestFor(rawToken),
    );
    expect(thirtyFirst.ok).toBe(false);
    if (!thirtyFirst.ok) expect(thirtyFirst.code).toBe('VELOCITY_SOFT_LIMIT');
    // The version did not move — the refusal happened before the mutation.
    const stillThirtyOne = await consoleDatabase.db.execute(
      sql`SELECT "version" FROM "Product" WHERE "id" = ${product.ids.productId}`,
    );
    expect(Number((stillThirtyOne.rows as unknown as readonly { version: number | string }[])[0]?.version)).toBe(31);

    // A fresh step-up CLEARS it: same session, same over-limit counter, now trusted this minute.
    await grantFreshStepUp();
    const afterStepUp = await updateProduct(
      { productId: product.ids.productId, expectedVersion: 31, idempotencyKey: 'soft-upd-32', title: 'Title 32' },
      requestFor(rawToken),
    );
    expect(afterStepUp.ok).toBe(true);
  });
});
