import { createIntentTokenService, type IntentBindings, type NoncePort } from '@repo/core/authz';
import { newId } from '@repo/core';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { updatePrice, FIRST_PRICE_TOKEN_OLD_MINOR } from '../../apps/console/src/actions/price';
import { __setIntentTokenServiceForTests } from '../../apps/console/src/actions/price';
import { undoAction } from '../../apps/console/src/actions/audit';
import { generateNonce, signIntent, timingSafeEqualHex } from '../../apps/console/src/server/crypto';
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
 * Phase 33c — `product.updatePrice`, against a REAL Postgres. A typo cannot sell an ₹84,000 painting
 * for ₹8,400: the change is token-verified, recomputed server-side, re-typed, stepped-up, reasoned,
 * audited in the same transaction, and alerted.
 *
 * The token's nonce burn is Redis, which this project runs UNCONFIGURED (for the rate limiter's
 * Postgres tier), so a fail-closed burn can only throw here. The tests inject a token service over an
 * IN-MEMORY nonce port (CI-safe) for the paths that need a successful burn, and use a THROWING port
 * to prove STORE_UNAVAILABLE = deny. The signer is the REAL one, so signatures are genuine.
 */

const USER_AGENT = 'UpdatePriceTest/1.0';
const OLD_MINOR = 8_400_000n; // ₹84,000
const NEW_MINOR = 840_000n; // ₹8,400 — a 90% drop and a lost digit: the guard trips

let adminUserId: string;
let clientIp: string;
let cleanups: Array<() => Promise<void>>;
let burned: Set<string>;

/** An in-memory single-use port — the fake Redis, with the burn set exposed for replay tests. */
function inMemoryPort(): NoncePort {
  return {
    burn(nonce) {
      if (burned.has(nonce)) return Promise.resolve('ALREADY_USED');
      burned.add(nonce);
      return Promise.resolve('BURNED');
    },
  };
}
const THROWING_PORT: NoncePort = { burn: () => Promise.reject(new Error('redis down')) };

function tokenService(port: NoncePort) {
  return createIntentTokenService({ sign: signIntent, timingSafeEqual: timingSafeEqualHex, noncePort: port });
}

beforeEach(async () => {
  adminUserId = await insertAdminUser({ isActive: true });
  clientIp = `203.0.113.${Math.floor(Math.random() * 200) + 1}-${adminUserId.slice(0, 8)}`;
  cleanups = [];
  burned = new Set();
  __setIntentTokenServiceForTests(tokenService(inMemoryPort()));
});

afterEach(async () => {
  __setIntentTokenServiceForTests(null);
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

/** A fully-authenticated session with a PRICE step-up recorded at `stepUpAt`. */
async function session(stepUpAt: Date | null): Promise<string> {
  await insertAdminCredentials(adminUserId, 2);
  await consoleDatabase.db.execute(
    sql`UPDATE "AdminUser" SET "recoveryCodesAcknowledgedAt" = now() WHERE "id" = ${adminUserId}`,
  );
  const { rawToken } = await insertAdminSession({
    adminUserId,
    factorsJson: {
      google: true,
      passkey: true,
      stepUpAt: stepUpAt === null ? {} : { PRICE: stepUpAt.toISOString() },
    },
    ip: clientIp,
    userAgent: USER_AGENT,
  });
  return rawToken;
}

function requestFor(rawToken: string) {
  return { origin: env.ADMIN_ORIGIN, cookieHeader: cookieHeader(rawToken), ip: clientIp, userAgent: USER_AGENT };
}

async function seedFixture(priceMinor = OLD_MINOR) {
  const fixture = await makeProductFixture({ status: 'DRAFT', priceMinor });
  cleanups.push(() => fixture.cleanup());
  return fixture;
}

/** Mint a token bound to `bindings`, with an explicit nonce and issued-at (defaults: fresh, 1 min ago). */
function mint(bindings: IntentBindings, opts: { nonce?: string; iat?: Date; port?: NoncePort } = {}): string {
  const service = tokenService(opts.port ?? inMemoryPort());
  return service.mint(bindings, opts.nonce ?? generateNonce(), opts.iat ?? new Date(Date.now() - 60_000));
}

function bindingsFor(variantId: string, old = OLD_MINOR, next = NEW_MINOR): IntentBindings {
  return {
    actorId: adminUserId,
    variantId,
    currency: 'INR',
    oldPriceMinor: old.toString(),
    newPriceMinor: next.toString(),
  };
}

async function priceRow(variantId: string): Promise<{ priceMinor: bigint; version: number }> {
  const result = await consoleDatabase.db.execute(
    sql`SELECT "priceMinor", "version" FROM "VariantPrice" WHERE "variantId" = ${variantId} AND "currency" = 'INR'`,
  );
  const row = (result.rows as unknown as readonly { priceMinor: bigint | string; version: number | string }[])[0]!;
  return { priceMinor: BigInt(row.priceMinor), version: Number(row.version) };
}

async function auditRowsForActor(): Promise<Array<{ action: string; beforeJson: unknown; afterJson: unknown; entityId: string }>> {
  const result = await consoleDatabase.db.execute(
    sql`SELECT "action", "beforeJson", "afterJson", "entityId" FROM "AuditLog" WHERE "actorId" = ${adminUserId}`,
  );
  return result.rows as unknown as Array<{ action: string; beforeJson: unknown; afterJson: unknown; entityId: string }>;
}

const FRESH_STEP_UP = () => new Date(); // now — after the token's iat (1 min ago)
const REASON = 'Correcting a mistyped price.';

/** The full valid payload for the ₹84,000 → ₹8,400 change; individual fields overridden per test. */
function payload(variantId: string, token: string, over: Record<string, unknown> = {}) {
  return {
    variantId,
    currency: 'INR' as const,
    newPriceMinor: NEW_MINOR.toString(),
    retypedPriceMinor: NEW_MINOR.toString(),
    reason: REASON,
    intentToken: token,
    expectedVersion: 1,
    idempotencyKey: `upd-${variantId}`,
    ...over,
  };
}

describe('product.updatePrice — the happy path', () => {
  it('writes the new price, one audit row and one PRICE_CHANGE alert, with retype + fresh passkey + reason', async () => {
    const fixture = await seedFixture();
    const token = mint(bindingsFor(fixture.ids.variantId));
    const rawToken = await session(FRESH_STEP_UP());

    const result = await updatePrice(payload(fixture.ids.variantId, token), requestFor(rawToken));
    expect(result.ok).toBe(true);

    // The price moved and the version bumped.
    const row = await priceRow(fixture.ids.variantId);
    expect(row.priceMinor).toBe(NEW_MINOR);
    expect(row.version).toBe(2);

    // Exactly one audit row for the change, on the variant, before/after money-serialised.
    const rows = await auditRowsForActor();
    const priceRows = rows.filter((r) => r.action === 'product.updatePrice');
    expect(priceRows).toHaveLength(1);
    expect(priceRows[0]!.entityId).toBe(fixture.ids.variantId);
    expect((priceRows[0]!.beforeJson as { minor?: string }).minor).toBe('8400000');
    expect((priceRows[0]!.afterJson as { price?: { minor?: string } }).price?.minor).toBe('840000');

    // Exactly one PRICE_CHANGE alert.
    const alerts = (await readAlertRows(adminUserId)).filter((a) => a.type === 'PRICE_CHANGE');
    expect(alerts).toHaveLength(1);
  });
});

describe('product.updatePrice — the confirmation is not the payload (AC 4)', () => {
  it('a forged {confirmed:true,stepUp:true} extra key is refused by the strict parse, nothing written', async () => {
    const fixture = await seedFixture();
    const token = mint(bindingsFor(fixture.ids.variantId));
    const rawToken = await session(FRESH_STEP_UP());

    const result = await updatePrice(
      payload(fixture.ids.variantId, token, { confirmed: true, stepUp: true }),
      requestFor(rawToken),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('INVALID_INPUT');
    expect((await priceRow(fixture.ids.variantId)).priceMinor).toBe(OLD_MINOR);
    expect((await auditRowsForActor()).filter((r) => r.action === 'product.updatePrice')).toHaveLength(0);
  });

  it('no session writes nothing at all', async () => {
    const fixture = await seedFixture();
    const token = mint(bindingsFor(fixture.ids.variantId));
    const result = await updatePrice(payload(fixture.ids.variantId, token), requestFor(newId()));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('NOT_PERMITTED');
    expect((await priceRow(fixture.ids.variantId)).priceMinor).toBe(OLD_MINOR);
  });
});

describe('product.updatePrice — the token gate (every failure is PRICE_CONFIRMATION_INVALID)', () => {
  it('an expired token is refused', async () => {
    const fixture = await seedFixture();
    const token = mint(bindingsFor(fixture.ids.variantId), { iat: new Date(Date.now() - 400_000) });
    const rawToken = await session(FRESH_STEP_UP());
    const result = await updatePrice(payload(fixture.ids.variantId, token), requestFor(rawToken));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('PRICE_CONFIRMATION_INVALID');
    expect((await priceRow(fixture.ids.variantId)).priceMinor).toBe(OLD_MINOR);
  });

  it('a token bound to a different variant is refused', async () => {
    const fixture = await seedFixture();
    const token = mint(bindingsFor(newId())); // some other variant
    const rawToken = await session(FRESH_STEP_UP());
    const result = await updatePrice(payload(fixture.ids.variantId, token), requestFor(rawToken));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('PRICE_CONFIRMATION_INVALID');
  });

  it('a replayed nonce is refused (single-use)', async () => {
    const fixture = await seedFixture();
    const nonce = generateNonce();
    burned.add(nonce); // this nonce was already spent
    const token = mint(bindingsFor(fixture.ids.variantId), { nonce });
    const rawToken = await session(FRESH_STEP_UP());
    const result = await updatePrice(payload(fixture.ids.variantId, token), requestFor(rawToken));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('PRICE_CONFIRMATION_INVALID');
    expect((await priceRow(fixture.ids.variantId)).priceMinor).toBe(OLD_MINOR);
  });

  it('a passkey presented BEFORE the preview (iat > stepUpAt) is refused', async () => {
    const fixture = await seedFixture();
    const token = mint(bindingsFor(fixture.ids.variantId), { iat: new Date() }); // minted now
    const rawToken = await session(new Date(Date.now() - 120_000)); // stepped up 2 min ago (before)
    const result = await updatePrice(payload(fixture.ids.variantId, token), requestFor(rawToken));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('PRICE_CONFIRMATION_INVALID');
  });

  it('an unreachable burn store DENIES (fail closed) — STORE_UNAVAILABLE surfaces as PRICE_CONFIRMATION_INVALID', async () => {
    __setIntentTokenServiceForTests(tokenService(THROWING_PORT));
    const fixture = await seedFixture();
    const token = mint(bindingsFor(fixture.ids.variantId), { port: THROWING_PORT });
    const rawToken = await session(FRESH_STEP_UP());
    const result = await updatePrice(payload(fixture.ids.variantId, token), requestFor(rawToken));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('PRICE_CONFIRMATION_INVALID');
    expect((await priceRow(fixture.ids.variantId)).priceMinor).toBe(OLD_MINOR);
  });
});

describe('product.updatePrice — the domain and concurrency refusals', () => {
  it('a retype mismatch when the guard trips is refused', async () => {
    const fixture = await seedFixture();
    const token = mint(bindingsFor(fixture.ids.variantId));
    const rawToken = await session(FRESH_STEP_UP());
    const result = await updatePrice(
      payload(fixture.ids.variantId, token, { retypedPriceMinor: '84000' }), // != newPriceMinor
      requestFor(rawToken),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('PRICE_RETYPE_MISMATCH');
    expect((await priceRow(fixture.ids.variantId)).priceMinor).toBe(OLD_MINOR);
  });

  it('a no-op (new === live) is refused PRICE_UNCHANGED at the action, no version bump', async () => {
    const fixture = await seedFixture();
    // A token whose old and new are BOTH the live price.
    const token = mint(bindingsFor(fixture.ids.variantId, OLD_MINOR, OLD_MINOR));
    const rawToken = await session(FRESH_STEP_UP());
    const result = await updatePrice(
      payload(fixture.ids.variantId, token, {
        newPriceMinor: OLD_MINOR.toString(),
        retypedPriceMinor: OLD_MINOR.toString(),
      }),
      requestFor(rawToken),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('PRICE_UNCHANGED');
    expect((await priceRow(fixture.ids.variantId)).version).toBe(1);
  });

  it('a price that moved under her (stale version) is refused STALE_VERSION, both values returned', async () => {
    const fixture = await seedFixture();
    const token = mint(bindingsFor(fixture.ids.variantId));
    const rawToken = await session(FRESH_STEP_UP());
    // A concurrent writer bumps the version WITHOUT changing the price value (so the token's
    // oldPrice still matches, but expectedVersion=1 is stale).
    await consoleDatabase.db.execute(
      sql`UPDATE "VariantPrice" SET "version" = "version" + 1 WHERE "variantId" = ${fixture.ids.variantId} AND "currency" = 'INR'`,
    );
    const result = await updatePrice(payload(fixture.ids.variantId, token), requestFor(rawToken));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('STALE_VERSION');
    expect((await priceRow(fixture.ids.variantId)).priceMinor).toBe(OLD_MINOR);
  });

  it('a missing PRICE step-up is refused by the kernel gate (STEP_UP_REQUIRED)', async () => {
    const fixture = await seedFixture();
    const token = mint(bindingsFor(fixture.ids.variantId));
    const rawToken = await session(null); // no step-up
    const result = await updatePrice(payload(fixture.ids.variantId, token), requestFor(rawToken));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('STEP_UP_REQUIRED');
    expect((await priceRow(fixture.ids.variantId)).priceMinor).toBe(OLD_MINOR);
  });
});

/**
 * Phase 35g.1 §C — the FIRST INR price. `product.create` seeds none; the SAME guarded action INSERTs
 * the first row (priceMinor > 0) with no prior price to swing against — the null-prior case must not
 * crash the swing check, and there is no swing-refusal, but the passkey step-up + reason + owner
 * alert + AuditLog row are all still demanded. Phase-33's UPDATE path (above) is unchanged.
 */
describe('product.updatePrice — the first INR price is INSERTED through the full guard (§C)', () => {
  /** A DRAFT variant with NO INR price: seed the fixture, then delete its seeded price row. */
  async function priceless() {
    const fixture = await seedFixture();
    await consoleDatabase.db.execute(
      sql`DELETE FROM "VariantPrice" WHERE "variantId" = ${fixture.ids.variantId} AND "currency" = 'INR'`,
    );
    // Run BEFORE the fixture's own cleanup (LIFO): the INSERTed first-price row carries a NEW id the
    // fixture cleanup does not know, so delete by variantId or the variant delete would FK-fail.
    cleanups.push(async () => {
      await consoleDatabase.db.execute(
        sql`DELETE FROM "VariantPrice" WHERE "variantId" = ${fixture.ids.variantId}`,
      );
    });
    return fixture;
  }

  function firstPriceBindings(variantId: string, next: bigint): IntentBindings {
    return {
      actorId: adminUserId,
      variantId,
      currency: 'INR',
      oldPriceMinor: FIRST_PRICE_TOKEN_OLD_MINOR,
      newPriceMinor: next.toString(),
    };
  }

  async function priceRowOrNull(variantId: string): Promise<bigint | null> {
    const result = await consoleDatabase.db.execute(
      sql`SELECT "priceMinor" FROM "VariantPrice" WHERE "variantId" = ${variantId} AND "currency" = 'INR' AND "deletedAt" IS NULL`,
    );
    const row = (result.rows as unknown as readonly { priceMinor: bigint | string }[])[0];
    return row === undefined ? null : BigInt(row.priceMinor);
  }

  it('INSERTS the first row (a large ₹84,000 first price does NOT trip a phantom swing), one audit row + one alert', async () => {
    const fixture = await priceless();
    expect(await priceRowOrNull(fixture.ids.variantId)).toBeNull();

    const token = mint(firstPriceBindings(fixture.ids.variantId, OLD_MINOR)); // ₹84,000, first price
    const rawToken = await session(FRESH_STEP_UP());
    const result = await updatePrice(
      payload(fixture.ids.variantId, token, {
        newPriceMinor: OLD_MINOR.toString(),
        retypedPriceMinor: OLD_MINOR.toString(),
      }),
      requestFor(rawToken),
    );
    expect(result.ok).toBe(true);

    const row = await priceRow(fixture.ids.variantId);
    expect(row.priceMinor).toBe(OLD_MINOR);
    expect(row.version).toBe(1); // a fresh INSERT starts at version 1

    // Exactly one audit row (before = null, after money-serialised) and one PRICE_CHANGE alert.
    const priceRows = (await auditRowsForActor()).filter((r) => r.action === 'product.updatePrice');
    expect(priceRows).toHaveLength(1);
    expect(priceRows[0]!.beforeJson).toBeNull();
    expect((priceRows[0]!.afterJson as { price?: { minor?: string } }).price?.minor).toBe('8400000');
    const alerts = (await readAlertRows(adminUserId)).filter((a) => a.type === 'PRICE_CHANGE');
    expect(alerts).toHaveLength(1);
  });

  it('then a subsequent change UPDATEs the same row (never a second INSERT)', async () => {
    const fixture = await priceless();
    // First price ₹5,000.
    const firstToken = mint(firstPriceBindings(fixture.ids.variantId, 500_000n));
    const firstResult = await updatePrice(
      payload(fixture.ids.variantId, firstToken, {
        newPriceMinor: '500000',
        retypedPriceMinor: '500000',
        idempotencyKey: `first-${fixture.ids.variantId}`,
      }),
      requestFor(await session(FRESH_STEP_UP())),
    );
    expect(firstResult.ok).toBe(true);

    // Now ₹6,000 — an UPDATE of the version-1 row (a +20% change, no retype), version → 2. A
    // DISTINCT idempotency key, or the kernel would replay the insert result.
    const changeToken = mint(bindingsFor(fixture.ids.variantId, 500_000n, 600_000n));
    const changeResult = await updatePrice(
      payload(fixture.ids.variantId, changeToken, {
        newPriceMinor: '600000',
        retypedPriceMinor: '600000',
        idempotencyKey: `change-${fixture.ids.variantId}`,
      }),
      requestFor(await session(FRESH_STEP_UP())),
    );
    expect(changeResult.ok).toBe(true);
    const row = await priceRow(fixture.ids.variantId);
    expect(row.priceMinor).toBe(600_000n);
    expect(row.version).toBe(2);
    // Exactly ONE INR row for this variant — the INSERT then UPDATE never forked a second.
    const count = await consoleDatabase.db.execute(
      sql`SELECT count(*)::int AS n FROM "VariantPrice" WHERE "variantId" = ${fixture.ids.variantId} AND "currency" = 'INR'`,
    );
    expect(Number((count.rows[0] as { n: number }).n)).toBe(1);
  });

  it('refuses a zero first price (priceMinor <= 0) — no row created', async () => {
    const fixture = await priceless();
    const token = mint(firstPriceBindings(fixture.ids.variantId, 0n));
    const result = await updatePrice(
      payload(fixture.ids.variantId, token, { newPriceMinor: '0', retypedPriceMinor: '0' }),
      requestFor(await session(FRESH_STEP_UP())),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('PRICE_NOT_POSITIVE');
    expect(await priceRowOrNull(fixture.ids.variantId)).toBeNull();
  });
});

/**
 * The 32e binding: `product.updatePrice` is the FIRST real guarded(PRICE)+undoable action, so it is
 * where `audit.undo`'s INHERITED step-up and alert bind to a live action (previously only a fixture).
 */
describe('product.updatePrice — undoing it inherits the PRICE step-up and the alert (ADM-003)', () => {
  async function makeChange(): Promise<{ variantId: string; auditId: string }> {
    const fixture = await seedFixture();
    const token = mint(bindingsFor(fixture.ids.variantId));
    const result = await updatePrice(payload(fixture.ids.variantId, token), requestFor(await session(FRESH_STEP_UP())));
    if (!result.ok) throw new Error(`setup change failed: ${result.code}`);
    return { variantId: fixture.ids.variantId, auditId: result.auditId };
  }

  it('undo with a fresh PRICE step-up restores the price and writes a second row (its alert dedups within the minute)', async () => {
    const { variantId, auditId } = await makeChange();
    expect((await priceRow(variantId)).priceMinor).toBe(NEW_MINOR); // changed
    const alertsBefore = (await readAlertRows(adminUserId)).filter((a) => a.type === 'PRICE_CHANGE').length;

    const undone = await undoAction(
      { auditId, idempotencyKey: `undo-${variantId}` },
      requestFor(await session(FRESH_STEP_UP())),
    );
    expect(undone.ok).toBe(true);

    // The price is back, via a NEW row on the same variant carrying undoesAuditId — the original
    // (auditId) is untouched.
    expect((await priceRow(variantId)).priceMinor).toBe(OLD_MINOR);
    const undoRow = await consoleDatabase.db.execute(
      sql`SELECT "action", "entityType", "entityId" FROM "AuditLog" WHERE "undoesAuditId" = ${auditId} LIMIT 1`,
    );
    const row = (undoRow.rows as unknown as readonly { action: string; entityType: string; entityId: string }[])[0];
    expect(row?.action).toBe('audit.undo');
    expect(row?.entityType).toBe('ProductVariant');
    expect(row?.entityId).toBe(variantId);

    // The undo INHERITS the PRICE_CHANGE alert (audit.undo returns alert: registered.alert, kernel
    // emits it) — but SEC-252 collapses the change and its SAME-minute undo on the SAME variant into
    // ONE PRICE_CHANGE row: the owner is told once about churn on this variant, correctly. The
    // inherited emit is proven in isolation in undo.test.ts, where no prior same-minute alert exists
    // to dedup against. So the count does NOT rise here — that IS the dedup working.
    const alertsAfter = (await readAlertRows(adminUserId)).filter((a) => a.type === 'PRICE_CHANGE').length;
    expect(alertsAfter).toBe(alertsBefore);
  });

  it('undo WITHOUT a fresh PRICE step-up is refused STEP_UP_REQUIRED (the guard is inherited)', async () => {
    const { variantId, auditId } = await makeChange();
    const undone = await undoAction(
      { auditId, idempotencyKey: `undo-${variantId}` },
      requestFor(await session(null)), // no PRICE step-up
    );
    expect(undone.ok).toBe(false);
    if (!undone.ok) expect(undone.code).toBe('STEP_UP_REQUIRED');
    expect((await priceRow(variantId)).priceMinor).toBe(NEW_MINOR); // still changed — not undone
  });
});
