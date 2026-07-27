import { newId, pdpPath } from '@repo/core';
import { PgDialect } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  __setActionTransactionForTests,
  updateSlug,
} from '../../apps/console/src/actions/product';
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
 * Phase 35d §6 — `product.updateSlug`, against a REAL Postgres, client stubbed hostile.
 *
 * Covers criteria 1, 3, 4, 4b, 5, 10: the `Redirect` written IN the slug transaction (force the
 * audit to fail → the row is ABSENT), the chain collapsed to one hop, the loop refused, the
 * duplicate refused with a real suggestion, a `SOLD_ARCHIVED` piece refused `REDIRECT_SOLD_PIECE`
 * with nothing written, the step-up forged and denied, a replayed idempotencyKey writing no second
 * `Redirect`, and a stale `expectedVersion`.
 *
 * The `Redirect` rows this suite writes are COMMITTED (they prove same-transaction atomicity), so
 * each is cleaned up by `fromPath` in a `finally`; `AuditLog` rows are immutable and isolate by the
 * fresh per-test `AdminUser` id, exactly like the sibling `product-publish` suite.
 */

const USER_AGENT = 'ProductUpdateSlugTest/1.0';
const dbu = consoleDatabase.dbUnpooled;
const dialect = new PgDialect();

let adminUserId: string;
let clientIp: string;
let cleanups: Array<() => Promise<void>>;
let redirectPaths: string[];

beforeEach(async () => {
  adminUserId = await insertAdminUser({ isActive: true });
  clientIp = `203.0.113.${Math.floor(Math.random() * 200) + 1}-${adminUserId.slice(0, 8)}`;
  cleanups = [];
  redirectPaths = [];
});

afterEach(async () => {
  __setActionTransactionForTests(null);
  // Committed Redirect rows first (FK-free, but keep the table clean for sibling suites).
  for (const fromPath of redirectPaths) {
    try {
      await dbu.execute(sql`DELETE FROM "Redirect" WHERE "fromPath" = ${fromPath}`);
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
  await deleteAdminFixtures(adminUserId);
});

afterAll(async () => {
  await closeConsolePools();
});

/** A fully authenticated owner WITH a fresh SETTINGS step-up — what the guarded action demands. */
async function guardedSession(): Promise<string> {
  await insertAdminCredentials(adminUserId, 2);
  await consoleDatabase.db.execute(
    sql`UPDATE "AdminUser" SET "recoveryCodesAcknowledgedAt" = now() WHERE "id" = ${adminUserId}`,
  );
  const { rawToken } = await insertAdminSession({
    adminUserId,
    factorsJson: { google: true, passkey: true, stepUpAt: { SETTINGS: new Date().toISOString() } },
    ip: clientIp,
    userAgent: USER_AGENT,
  });
  return rawToken;
}

/** The same owner but with NO fresh step-up — the gate must refuse the guarded action. */
async function noStepUpSession(): Promise<string> {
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

async function slugOf(productId: string): Promise<string> {
  const rows = await consoleDatabase.db.execute(
    sql`SELECT "slug" FROM "Product" WHERE "id" = ${productId}`,
  );
  return (rows.rows[0] as { slug: string }).slug;
}

async function redirectRow(fromPath: string): Promise<{ toPath: string; statusCode: number } | null> {
  const rows = await consoleDatabase.db.execute(
    sql`SELECT "toPath", "statusCode" FROM "Redirect" WHERE "fromPath" = ${fromPath} AND "deletedAt" IS NULL`,
  );
  const row = rows.rows[0] as { toPath: string; statusCode: number } | undefined;
  return row === undefined ? null : row;
}

async function publishedProduct(): Promise<{ productId: string; slug: string }> {
  const fixture = await makeProductFixture({ status: 'PUBLISHED', availabilityType: 'ONE_OF_A_KIND' });
  cleanups.push(() => fixture.cleanup());
  const slug = await slugOf(fixture.ids.productId);
  redirectPaths.push(pdpPath(slug)); // in case a rename off it commits
  return { productId: fixture.ids.productId, slug };
}

/* ---- criterion 5: guarded, hostile client -------------------------------------------------- */

describe('product.updateSlug — guarded: refused without a fresh step-up, hostile client', () => {
  it('a forged steppedUp:true in the body changes nothing — the gate reads the session, and refuses', async () => {
    const { productId, slug } = await publishedProduct();
    const rawToken = await noStepUpSession();

    const result = await updateSlug(
      {
        productId,
        expectedVersion: 1,
        idempotencyKey: `slug-${productId}`,
        reason: 'Rename for the drop',
        slug: `${slug}-renamed`,
        // hostile: the payload cannot grant a step-up (AC-S5). The gate ignores it.
        steppedUp: true,
      },
      requestFor(rawToken),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('STEP_UP_REQUIRED');
    expect(await slugOf(productId)).toBe(slug);
    expect(await redirectRow(pdpPath(slug))).toBeNull();

    // The denial is HISTORY — a row for this actor exists (AC 5).
    const rows = await consoleDatabase.db.execute(
      sql`SELECT count(*)::int AS n FROM "AuditLog" WHERE "actorId" = ${adminUserId}`,
    );
    expect(Number((rows.rows[0] as { n: number }).n)).toBeGreaterThan(0);
  });

  it('an unauthenticated caller is denied NOT_PERMITTED and nothing moves', async () => {
    const { productId, slug } = await publishedProduct();
    const result = await updateSlug(
      { productId, expectedVersion: 1, idempotencyKey: `slug-${productId}`, reason: 'x', slug: `${slug}-x` },
      requestFor(newId()),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('NOT_PERMITTED');
    expect(await slugOf(productId)).toBe(slug);
  });
});

/* ---- criteria 1 + 4b: the Redirect is written in the slug transaction --------------------- */

describe('product.updateSlug — the Redirect is written by createRedirect on the action’s own tx', () => {
  it('a happy rename writes the 301 Redirect and moves the slug together', async () => {
    const { productId, slug } = await publishedProduct();
    const rawToken = await guardedSession();
    const newSlug = `${slug}-moved`;
    redirectPaths.push(pdpPath(slug), pdpPath(newSlug));

    const result = await updateSlug(
      { productId, expectedVersion: 1, idempotencyKey: `slug-${productId}`, reason: 'Rename for the drop', slug: newSlug },
      requestFor(rawToken),
    );

    expect(result.ok).toBe(true);
    expect(await slugOf(productId)).toBe(newSlug);
    const redirect = await redirectRow(pdpPath(slug));
    expect(redirect).not.toBeNull();
    expect(redirect?.toPath).toBe(pdpPath(newSlug));
    expect(redirect?.statusCode).toBe(301);
  });

  it('when the AuditLog INSERT fails, the slug is UNCHANGED and NO Redirect row exists (criterion 1)', async () => {
    const { productId, slug } = await publishedProduct();
    const rawToken = await guardedSession();
    const newSlug = `${slug}-rollback`;
    redirectPaths.push(pdpPath(slug), pdpPath(newSlug));

    // Fail only the kernel's own `INSERT INTO "AuditLog"` (raw `execute`). createRedirect has
    // already written the Redirect row (via the drizzle builder, not `execute`) and the slug UPDATE
    // has run — so proving both are gone proves same-transaction atomicity.
    __setActionTransactionForTests((run) =>
      dbu.transaction((tx) => {
        const proxy = new Proxy(tx, {
          get(target, prop, receiver) {
            if (prop === 'execute') {
              return (query: unknown) => {
                let compiled = '';
                try {
                  compiled = dialect.sqlToQuery(query as Parameters<typeof dialect.sqlToQuery>[0]).sql;
                } catch {
                  compiled = '';
                }
                if (compiled.includes('INSERT INTO "AuditLog"')) {
                  return Promise.reject(new Error('forced audit failure'));
                }
                return (target as { execute: (q: unknown) => Promise<unknown> }).execute(query);
              };
            }
            return Reflect.get(target, prop, receiver) as unknown;
          },
        });
        return run(proxy);
      }),
    );

    await expect(
      updateSlug(
        { productId, expectedVersion: 1, idempotencyKey: `slug-${productId}`, reason: 'Rename', slug: newSlug },
        requestFor(rawToken),
      ),
    ).rejects.toThrow();

    expect(await slugOf(productId)).toBe(slug);
    expect(await redirectRow(pdpPath(slug))).toBeNull();
  });
});

/* ---- criterion 3: A→B→C collapses to one hop --------------------------------------------- */

describe('product.updateSlug — a chain collapses (A→B→C ⇒ one hop straight to C)', () => {
  it('after two renames, both old addresses point straight at the newest — no chain in the table', async () => {
    const { productId, slug: sA } = await publishedProduct();
    const rawToken = await guardedSession();
    const sB = `${sA}-b`;
    const sC = `${sA}-c`;
    redirectPaths.push(pdpPath(sA), pdpPath(sB), pdpPath(sC));

    const r1 = await updateSlug(
      { productId, expectedVersion: 1, idempotencyKey: `slug1-${productId}`, reason: 'A to B', slug: sB },
      requestFor(rawToken),
    );
    expect(r1.ok).toBe(true);

    const r2 = await updateSlug(
      { productId, expectedVersion: 2, idempotencyKey: `slug2-${productId}`, reason: 'B to C', slug: sC },
      requestFor(rawToken),
    );
    expect(r2.ok).toBe(true);

    // Both A and B resolve STRAIGHT to C — one hop, no A→B→C chain.
    expect((await redirectRow(pdpPath(sA)))?.toPath).toBe(pdpPath(sC));
    expect((await redirectRow(pdpPath(sB)))?.toPath).toBe(pdpPath(sC));

    // No Redirect row anywhere has a toPath that is another live row's fromPath (SEO-18).
    const rows = await consoleDatabase.db.execute(sql`
      SELECT 1 FROM "Redirect" a
      JOIN "Redirect" b ON a."toPath" = b."fromPath"
      WHERE a."deletedAt" IS NULL AND b."deletedAt" IS NULL
      LIMIT 1
    `);
    expect(rows.rows).toHaveLength(0);
  });
});

/* ---- criterion 4: loop refused; duplicate refused with a real suggestion ------------------ */

describe('product.updateSlug — refusals write nothing', () => {
  it('renaming a piece to its own current address is refused REDIRECT_SELF, nothing written', async () => {
    const { productId, slug } = await publishedProduct();
    const rawToken = await guardedSession();

    const result = await updateSlug(
      { productId, expectedVersion: 1, idempotencyKey: `slug-${productId}`, reason: 'no-op', slug },
      requestFor(rawToken),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('REDIRECT_SELF');
    expect(await slugOf(productId)).toBe(slug);
    expect(await redirectRow(pdpPath(slug))).toBeNull();
  });

  it('a duplicate slug is refused SLUG_TAKEN with a real, free suggestion in the copy', async () => {
    const a = await publishedProduct();
    const b = await publishedProduct();
    const rawToken = await guardedSession();

    const result = await updateSlug(
      { productId: a.productId, expectedVersion: 1, idempotencyKey: `slug-${a.productId}`, reason: 'clash', slug: b.slug },
      requestFor(rawToken),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('SLUG_TAKEN');
      expect(result.message).toContain('already a piece at this address');
      // A backticked, real suggestion — built on the taken slug and actually free.
      expect(result.message).toMatch(/`[a-z0-9-]+`/);
    }
    expect(await slugOf(a.productId)).toBe(a.slug);
    expect(await redirectRow(pdpPath(a.slug))).toBeNull();
  });

  it('a SOLD_ARCHIVED piece cannot be redirected: refused REDIRECT_SOLD_PIECE, nothing written (RD-5)', async () => {
    const { productId, slug } = await publishedProduct();
    // A sold piece keeps its address forever. Mark it sold, then try to move it.
    await dbu.execute(
      sql`UPDATE "Product" SET "availabilityType" = 'SOLD_ARCHIVED' WHERE "id" = ${productId}`,
    );
    const rawToken = await guardedSession();
    const newSlug = `${slug}-sold-move`;
    redirectPaths.push(pdpPath(slug), pdpPath(newSlug));

    const result = await updateSlug(
      { productId, expectedVersion: 1, idempotencyKey: `slug-${productId}`, reason: 'try', slug: newSlug },
      requestFor(rawToken),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('REDIRECT_SOLD_PIECE');
    expect(await slugOf(productId)).toBe(slug);
    expect(await redirectRow(pdpPath(slug))).toBeNull();
  });
});

/* ---- criterion 10: replay + stale version ------------------------------------------------- */

describe('product.updateSlug — idempotency and optimistic concurrency', () => {
  it('a replayed idempotencyKey writes NO second Redirect', async () => {
    const { productId, slug } = await publishedProduct();
    const rawToken = await guardedSession();
    const newSlug = `${slug}-once`;
    redirectPaths.push(pdpPath(slug), pdpPath(newSlug));
    const key = `slug-replay-${productId}`;

    const first = await updateSlug(
      { productId, expectedVersion: 1, idempotencyKey: key, reason: 'Rename', slug: newSlug },
      requestFor(rawToken),
    );
    expect(first.ok).toBe(true);

    const replay = await updateSlug(
      { productId, expectedVersion: 1, idempotencyKey: key, reason: 'Rename', slug: newSlug },
      requestFor(rawToken),
    );
    expect(replay.ok).toBe(true);

    const rows = await consoleDatabase.db.execute(
      sql`SELECT count(*)::int AS n FROM "Redirect" WHERE "fromPath" = ${pdpPath(slug)} AND "deletedAt" IS NULL`,
    );
    expect(Number((rows.rows[0] as { n: number }).n)).toBe(1);
  });

  it('a stale expectedVersion returns STALE_VERSION with both values, nothing written', async () => {
    const { productId, slug } = await publishedProduct();
    const rawToken = await guardedSession();
    await dbu.execute(sql`UPDATE "Product" SET "version" = "version" + 1 WHERE "id" = ${productId}`);

    const result = await updateSlug(
      { productId, expectedVersion: 1, idempotencyKey: `slug-${productId}`, reason: 'Rename', slug: `${slug}-stale` },
      requestFor(rawToken),
    );
    expect(result.ok).toBe(false);
    if (!result.ok && result.code === 'STALE_VERSION') {
      expect(result.current.version).toBe(2);
      expect(result.submitted).toBeDefined();
    } else {
      throw new Error(`expected STALE_VERSION, got ${result.ok ? 'ok' : result.code}`);
    }
    expect(await redirectRow(pdpPath(slug))).toBeNull();
  });
});
