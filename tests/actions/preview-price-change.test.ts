import { newId } from '@repo/core';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { previewPriceChange } from '../../apps/console/src/actions/product';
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
 * Phase 33b §2.5 — `previewPriceChange`, against a REAL Postgres. It runs the guard server-side and
 * mints a token, and — the load-bearing property — it WRITES NOTHING: after any preview, the
 * `VariantPrice` row is byte-for-byte unchanged and `AuditLog` has zero new rows (AC 5). Fixtures
 * are DRAFT and carry the seeded ₹8,400 INR price (`840000` minor).
 */

const USER_AGENT = 'PreviewTest/1.0';
let adminUserId: string;
let clientIp: string;
let cleanups: Array<() => Promise<void>>;

beforeEach(async () => {
  adminUserId = await insertAdminUser({ isActive: true });
  clientIp = `198.51.100.${Math.floor(Math.random() * 200) + 1}-${adminUserId.slice(0, 8)}`;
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
  return {
    origin: env.ADMIN_ORIGIN,
    cookieHeader: cookieHeader(rawToken),
    ip: clientIp,
    userAgent: USER_AGENT,
  };
}

async function seedFixture() {
  const fixture = await makeProductFixture({ status: 'DRAFT', priceMinor: 840_000n });
  cleanups.push(() => fixture.cleanup());
  return fixture;
}

/**
 * Rows THIS actor is responsible for — never a global `count(*)`, which parallel spec files churn
 * concurrently (the same count-race that bites the listing/sitemap reads). A preview writes zero
 * rows for its actor; that is what "writes nothing" means and what is stable to assert.
 */
async function auditCountForActor(): Promise<number> {
  const result = await consoleDatabase.db.execute(
    sql`SELECT count(*)::int AS n FROM "AuditLog" WHERE "actorId" = ${adminUserId}`,
  );
  return Number((result.rows as unknown as readonly { n: number }[])[0]?.n);
}

async function priceOf(variantId: string): Promise<bigint> {
  const result = await consoleDatabase.db.execute(
    sql`SELECT "priceMinor" FROM "VariantPrice" WHERE "variantId" = ${variantId} AND "currency" = 'INR'`,
  );
  return BigInt((result.rows as unknown as readonly { priceMinor: bigint | string }[])[0]!.priceMinor);
}

describe('previewPriceChange — authorisation and the no-write guarantee', () => {
  it('is refused without a valid session, and writes nothing', async () => {
    const fixture = await seedFixture();
    const before = await auditCountForActor();

    const result = await previewPriceChange(
      { variantId: fixture.ids.variantId, currency: 'INR', newPriceMinor: '84000' },
      requestFor(newId()), // a cookie for a session that does not exist
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('NOT_PERMITTED');
    expect(await auditCountForActor()).toBe(before);
    expect(await priceOf(fixture.ids.variantId)).toBe(840_000n);
  });

  it('runs the guard and mints a bound token, writing nothing to VariantPrice or AuditLog', async () => {
    const fixture = await seedFixture();
    const rawToken = await session();
    const before = await auditCountForActor();

    const result = await previewPriceChange(
      { variantId: fixture.ids.variantId, currency: 'INR', newPriceMinor: '84000' }, // ₹8,400 → ₹840
      requestFor(rawToken),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const data = result.data;
    expect(data.ok).toBe(true);
    if (!data.ok) return;

    // The verdict is the guard's, unchanged: a 90% drop and a lost digit.
    expect(data.verdict.trips).toEqual(['SWING', 'DIGIT_COUNT']);
    expect(data.verdict.requiresRetype).toBe(true);
    expect(data.version).toBe(1);

    // The token binds exactly what the SERVER read/derived — old price from the row, actor from the
    // session — as decimal-string minor units.
    const body = data.intentToken.slice(0, data.intentToken.lastIndexOf('.'));
    const payload = JSON.parse(body) as Record<string, unknown>;
    expect(payload.action).toBe('product.updatePrice');
    expect(payload.actorId).toBe(adminUserId);
    expect(payload.variantId).toBe(fixture.ids.variantId);
    expect(payload.currency).toBe('INR');
    expect(payload.oldPriceMinor).toBe('840000');
    expect(payload.newPriceMinor).toBe('84000');

    // A preview is not a mutation.
    expect(await auditCountForActor()).toBe(before);
    expect(await priceOf(fixture.ids.variantId)).toBe(840_000n);
  });
});

describe('previewPriceChange — the domain refusals', () => {
  it('refuses a no-op price with PRICE_UNCHANGED', async () => {
    const fixture = await seedFixture();
    const rawToken = await session();
    const result = await previewPriceChange(
      { variantId: fixture.ids.variantId, currency: 'INR', newPriceMinor: '840000' }, // == live
      requestFor(rawToken),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.ok).toBe(false);
      if (!result.data.ok) expect(result.data.code).toBe('PRICE_UNCHANGED');
    }
  });

  it('refuses zero and negative twice over — regex for negatives, assertPricePositive for zero', async () => {
    const fixture = await seedFixture();
    const rawToken = await session();

    // '0' passes the ^\d+$ regex, then assertPricePositive refuses it — a domain PRICE_NOT_POSITIVE.
    const zero = await previewPriceChange(
      { variantId: fixture.ids.variantId, currency: 'INR', newPriceMinor: '0' },
      requestFor(rawToken),
    );
    expect(zero.ok).toBe(true);
    if (zero.ok) {
      expect(zero.data.ok).toBe(false);
      if (!zero.data.ok) expect(zero.data.code).toBe('PRICE_NOT_POSITIVE');
    }

    // '-100' never gets past the strict schema — the query itself is INVALID_INPUT.
    const negative = await previewPriceChange(
      { variantId: fixture.ids.variantId, currency: 'INR', newPriceMinor: '-100' },
      requestFor(rawToken),
    );
    expect(negative.ok).toBe(false);
    if (!negative.ok) expect(negative.code).toBe('INVALID_INPUT');
  });
});

describe('previewPriceChange — the swing threshold comes from the Setting row (NN-07)', () => {
  it('a change that is plausible at 50% trips SWING once the Setting says 10%, then self-heals when the row is deleted', async () => {
    const fixture = await seedFixture();
    const rawToken = await session();
    // ₹8,400 → ₹9,999 is +19% — under a 50% threshold, over a 10% one — and stays 4 digits, so
    // only SWING can move (never DIGIT_COUNT), which is exactly what this asserts.
    const request = {
      variantId: fixture.ids.variantId,
      currency: 'INR' as const,
      newPriceMinor: '999900',
    };

    try {
      await consoleDatabase.db.execute(
        sql`UPDATE "Setting" SET "valueJson" = '10'::jsonb WHERE "scope" = 'GLOBAL' AND "key" = 'priceGuardSwingPercent'`,
      );
      const tight = await previewPriceChange(request, requestFor(rawToken));
      expect(tight.ok).toBe(true);
      if (tight.ok && tight.data.ok) expect(tight.data.verdict.trips).toContain('SWING');

      // Delete the row entirely — the read must self-heal from the env default (50) and NOT trip.
      await consoleDatabase.db.execute(
        sql`DELETE FROM "Setting" WHERE "scope" = 'GLOBAL' AND "key" = 'priceGuardSwingPercent'`,
      );
      const healed = await previewPriceChange(request, requestFor(rawToken));
      expect(healed.ok).toBe(true);
      if (healed.ok && healed.data.ok) expect(healed.data.verdict.trips).not.toContain('SWING');

      // The delete-then-read restored the row.
      const rows = await consoleDatabase.db.execute(
        sql`SELECT "valueJson" AS v FROM "Setting" WHERE "scope" = 'GLOBAL' AND "key" = 'priceGuardSwingPercent'`,
      );
      expect((rows.rows as unknown as readonly { v: unknown }[]).length).toBe(1);
    } finally {
      // Restore the seeded default so no other spec sees a perturbed guard.
      await consoleDatabase.db.execute(
        sql`UPDATE "Setting" SET "valueJson" = '50'::jsonb WHERE "scope" = 'GLOBAL' AND "key" = 'priceGuardSwingPercent'`,
      );
    }
  });
});

describe('previewPriceChange — the FIRST price previews (no CURRENCY_UNPRICED refusal) (35g.1 §C)', () => {
  it('a variant with no INR row previews a first price, minting a token bound to the first-price sentinel', async () => {
    const fixture = await seedFixture();
    await consoleDatabase.db.execute(
      sql`DELETE FROM "VariantPrice" WHERE "variantId" = ${fixture.ids.variantId} AND "currency" = 'INR'`,
    );
    cleanups.push(async () => {
      await consoleDatabase.db.execute(sql`DELETE FROM "VariantPrice" WHERE "variantId" = ${fixture.ids.variantId}`);
    });
    const rawToken = await session();

    const result = await previewPriceChange(
      { variantId: fixture.ids.variantId, currency: 'INR', newPriceMinor: '8400000' }, // ₹84,000 first price
      requestFor(rawToken),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.ok).toBe(true);
    if (!result.data.ok) return;

    // No swing/digit-count trip on a first price — the null-prior guard, not a phantom ∞% swing.
    expect(result.data.verdict.trips).toEqual([]);
    expect(result.data.verdict.requiresRetype).toBe(false);

    // The token binds the first-price sentinel `'0'` (a token identity, never an arithmetic price —
    // the guard saw oldPrice = null above, which is why there is no phantom swing).
    const body = result.data.intentToken.slice(0, result.data.intentToken.lastIndexOf('.'));
    const payload = JSON.parse(body) as Record<string, unknown>;
    expect(payload.oldPriceMinor).toBe('0');
    expect(payload.newPriceMinor).toBe('8400000');
  });
});

describe('previewPriceChange — the token-minting oracle is rate-limited', () => {
  it('a burst past PREVIEW_PER_SESSION (30/min) is refused RATE_LIMITED', async () => {
    const fixture = await seedFixture();
    const rawToken = await session();
    const request = {
      variantId: fixture.ids.variantId,
      currency: 'INR' as const,
      newPriceMinor: '84000',
    };

    // The bucket allows 30 in the window; the 31st on the same session is refused.
    let lastCode: string | undefined;
    for (let i = 0; i < 31; i += 1) {
      const result = await previewPriceChange(request, requestFor(rawToken));
      if (!result.ok) lastCode = result.code;
    }
    expect(lastCode).toBe('RATE_LIMITED');
  });
});
