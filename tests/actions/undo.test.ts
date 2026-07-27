import { newId } from '@repo/core';
import {
  ExpectedVersionSchema,
  IdempotencyKeySchema,
  ReasonSchema,
} from '@repo/core/actions';
import { insertAuditRow, isUndone } from '@repo/db/repositories/audit';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { updateProduct } from '../../apps/console/src/actions/product';
// `audit.undo` registers via product.ts's `import './audit'` side effect; import the runner too.
import { undoAction } from '../../apps/console/src/actions/audit';
import { defineAction } from '../../apps/console/src/actions/_kernel/define-action';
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
 * Phase 32e §2.4 — the `audit.undo` ENGINE, against a REAL Postgres (canon §6 rule 8).
 *
 * An undo is a NEW append-only row carrying `undoesAuditId`; "has this been undone?" is the
 * projection `isUndone`, never a flag. Authority is INHERITED from the undone action — its
 * capability's mode grant and, above all, its step-up class: undoing a `PRICE` change demands a
 * fresh `PRICE` passkey exactly as the change did. The only M1 action with an `applyUndo` is the
 * unguarded `product.update`, so a locally-registered GUARDED fixture action (`PRICE`, undoable)
 * plus synthetic ledger rows written by the real `insertAuditRow` exercise the inherited step-up
 * AND the inherited owner alert now, rather than waiting for phase 33's `product.updatePrice`.
 *
 * DRAFT fixtures throughout, so the churn never touches the published listing other files walk.
 */

const USER_AGENT = 'UndoTest/1.0';

/**
 * A GUARDED, undoable fixture action — the shape phase 33's `product.updatePrice` will have, and
 * the only way to reach `audit.undo`'s inherited-step-up branch before it exists. Its handler is
 * never called (the tests write its ledger rows synthetically); its `applyUndo` is a no-op that
 * returns a marker, because what these tests assert is the UNDO ROW the kernel writes around it,
 * not a second mutation. Registered once, at module load, into the same registry `audit.undo`
 * reads with `getAction`.
 */
const GUARDED_FIXTURE_ID = 'test.audit.guardedUndoable';
const GuardedFixtureSchema = z
  .object({
    targetId: z.uuid(),
    expectedVersion: ExpectedVersionSchema,
    idempotencyKey: IdempotencyKeySchema,
    reason: ReasonSchema,
  })
  .strict();

defineAction<z.infer<typeof GuardedFixtureSchema>, { readonly undoneByFixture: true }>({
  id: GUARDED_FIXTURE_ID,
  capability: 'price.write',
  guarded: true,
  stepUpClass: 'PRICE',
  reasonRequired: true,
  studio: false,
  undoable: true,
  auditEntity: 'VariantPrice',
  alert: 'PRICE_CHANGE',
  versioned: true,
  schema: GuardedFixtureSchema,
  handler: () =>
    Promise.reject(new Error('fixture handler must never be called — undo tests write its rows directly')),
  applyUndo: () => Promise.resolve({ undoneByFixture: true as const }),
});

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
      // best-effort teardown
    }
  }
  await deleteAdminFixtures(adminUserId);
});

afterAll(async () => {
  await closeConsolePools();
});

/** A fully-authenticated session with the given per-class step-up map. */
async function session(stepUpAt: Record<string, string>): Promise<string> {
  await insertAdminCredentials(adminUserId, 2);
  await consoleDatabase.db.execute(
    sql`UPDATE "AdminUser" SET "recoveryCodesAcknowledgedAt" = now() WHERE "id" = ${adminUserId}`,
  );
  const { rawToken } = await insertAdminSession({
    adminUserId,
    factorsJson: { google: true, passkey: true, stepUpAt },
    ip: clientIp,
    userAgent: USER_AGENT,
  });
  return rawToken;
}

/** No step-up — valid for `product.update` (unguarded) and for the refusal paths. */
const plainSession = () => session({});
/** A fresh `PRICE` step-up — authorises undoing the guarded fixture. */
const priceSession = () => session({ PRICE: new Date().toISOString() });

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

/** The current text + version of a Product, straight from the row. */
async function readProduct(
  productId: string,
): Promise<{ title: string; subtitle: string | null; version: number } | null> {
  const result = await consoleDatabase.db.execute(
    sql`SELECT "title", "subtitle", "version" FROM "Product" WHERE "id" = ${productId}`,
  );
  const row = (result.rows as unknown as readonly { title: string; subtitle: string | null; version: number | string }[])[0];
  if (row === undefined) return null;
  return { title: row.title, subtitle: row.subtitle, version: Number(row.version) };
}

/** The undo row that reverses `auditId`, if one exists — the projection the engine defends. */
async function readUndoRowFor(
  auditId: string,
): Promise<{ action: string; entityType: string; entityId: string; beforeJson: unknown; afterJson: unknown } | null> {
  const result = await consoleDatabase.db.execute(
    sql`SELECT "action", "entityType", "entityId", "beforeJson", "afterJson"
        FROM "AuditLog" WHERE "undoesAuditId" = ${auditId} LIMIT 1`,
  );
  const row = (result.rows as unknown as readonly { action: string; entityType: string; entityId: string; beforeJson: unknown; afterJson: unknown }[])[0];
  return row ?? null;
}

/** Insert one real ledger row (via the production `insertAuditRow`) to be undone. Returns its id. */
async function seedAuditRow(input: {
  action: string;
  entityType: string;
  entityId: string;
  actorId: string;
  beforeJson?: unknown;
  afterJson?: unknown;
}): Promise<string> {
  const id = newId();
  await insertAuditRow(consoleDatabase.db, {
    id,
    at: new Date(),
    actorType: 'OWNER',
    actorId: input.actorId,
    mode: 'CONSOLE',
    entityType: input.entityType,
    entityId: input.entityId,
    action: input.action,
    beforeJson: input.beforeJson ?? { before: true },
    afterJson: input.afterJson ?? { after: true },
    reason: null,
    ip: clientIp,
    userAgent: USER_AGENT,
    undoesAuditId: null,
    idempotencyKey: null,
  });
  return id;
}

/* ------------------------------------------------------------------------------------------------
 * The happy path: undoing a text edit puts the words back, as ONE new append-only row.
 * ---------------------------------------------------------------------------------------------- */

describe('audit.undo — the happy path (product.update)', () => {
  it('given a text edit, when it is undone, then the text is restored and a NEW row carries undoesAuditId', async () => {
    const product = await seedDraft();
    const productId = product.ids.productId;
    const rawToken = await plainSession();
    const original = await readProduct(productId);

    // Edit the title (v1 → v2). The update's beforeJson captures the full prior text.
    const edit = await updateProduct(
      { productId, expectedVersion: 1, idempotencyKey: `edit-${productId}`, title: 'A Changed Title' },
      requestFor(rawToken),
    );
    expect(edit.ok).toBe(true);
    if (!edit.ok) return;
    const editAuditId = edit.auditId;
    expect((await readProduct(productId))?.title).toBe('A Changed Title');

    // Undo it.
    const undone = await undoAction(
      { auditId: editAuditId, idempotencyKey: `undo-${productId}` },
      requestFor(rawToken),
    );
    expect(undone.ok).toBe(true);

    // The words are back, and the row moved forward again (the undo is itself a write): v2 → v3.
    const after = await readProduct(productId);
    expect(after?.title).toBe(original?.title);
    expect(after?.version).toBe(3);

    // The undo is a NEW append-only row ON THE PRODUCT, pointing at the edit — never an UPDATE of it.
    const undoRow = await readUndoRowFor(editAuditId);
    expect(undoRow).not.toBeNull();
    expect(undoRow?.action).toBe('audit.undo');
    expect(undoRow?.entityType).toBe('Product');
    expect(undoRow?.entityId).toBe(productId);
    // Payloads are the edit's, SWAPPED: the undo leaves 'A Changed Title' and restores the original.
    expect((undoRow?.beforeJson as { title?: string })?.title).toBe('A Changed Title');
    expect((undoRow?.afterJson as { title?: string })?.title).toBe(original?.title);

    // The projection now reports the edit as undone.
    const wasUndone = await consoleDatabase.dbUnpooled.transaction((tx) => isUndone(tx, editAuditId));
    expect(wasUndone).toBe(true);
  });

  it('given the same undo replayed with the same idempotency key, when it runs twice, then it writes exactly one undo row', async () => {
    const product = await seedDraft();
    const productId = product.ids.productId;
    const rawToken = await plainSession();

    const edit = await updateProduct(
      { productId, expectedVersion: 1, idempotencyKey: `edit-${productId}`, title: 'Once Changed' },
      requestFor(rawToken),
    );
    if (!edit.ok) throw new Error('setup edit failed');

    const key = `undo-idem-${productId}`;
    const first = await undoAction({ auditId: edit.auditId, idempotencyKey: key }, requestFor(rawToken));
    const second = await undoAction({ auditId: edit.auditId, idempotencyKey: key }, requestFor(rawToken));

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    // A REPLAY, not a second undo: same auditId back, and the version moved only once (v2 → v3).
    if (first.ok && second.ok) expect(second.auditId).toBe(first.auditId);
    expect((await readProduct(productId))?.version).toBe(3);
    const undoRows = await consoleDatabase.db.execute(
      sql`SELECT count(*)::int AS n FROM "AuditLog" WHERE "undoesAuditId" = ${edit.auditId}`,
    );
    expect(Number((undoRows.rows as unknown as readonly { n: number }[])[0]?.n)).toBe(1);
  });
});

/* ------------------------------------------------------------------------------------------------
 * The refusals — every one BEFORE any write.
 * ---------------------------------------------------------------------------------------------- */

describe('audit.undo — the refusals', () => {
  it('given an already-undone row, when it is undone again with a fresh key, then it is refused ALREADY_UNDONE', async () => {
    const product = await seedDraft();
    const productId = product.ids.productId;
    const rawToken = await plainSession();

    const edit = await updateProduct(
      { productId, expectedVersion: 1, idempotencyKey: `edit-${productId}`, title: 'Changed' },
      requestFor(rawToken),
    );
    if (!edit.ok) throw new Error('setup edit failed');
    await undoAction({ auditId: edit.auditId, idempotencyKey: `undo1-${productId}` }, requestFor(rawToken));

    // A DIFFERENT key, so this reaches the handler rather than replaying the first undo.
    const again = await undoAction({ auditId: edit.auditId, idempotencyKey: `undo2-${productId}` }, requestFor(rawToken));
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.code).toBe('ALREADY_UNDONE');
  });

  it('given a row whose action is not undoable (product.restore), when it is undone, then it is refused NOT_UNDOABLE', async () => {
    const product = await seedDraft();
    const rawToken = await plainSession();
    const rowId = await seedAuditRow({
      action: 'product.restore', // registered, `undoable: false`
      entityType: 'Product',
      entityId: product.ids.productId,
      actorId: adminUserId,
    });

    const result = await undoAction({ auditId: rowId, idempotencyKey: `undo-${rowId}` }, requestFor(rawToken));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('NOT_UNDOABLE');
  });

  it('given a nonexistent auditId, when it is undone, then it is the opaque NOT_PERMITTED (no oracle)', async () => {
    const rawToken = await plainSession();
    const result = await undoAction({ auditId: newId(), idempotencyKey: `undo-${newId()}` }, requestFor(rawToken));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('NOT_PERMITTED');
  });

  it("given another admin's row, when this admin undoes it, then it is the opaque NOT_PERMITTED (IDOR)", async () => {
    const product = await seedDraft();
    const otherAdminId = await insertAdminUser({ isActive: true });
    cleanups.push(() => deleteAdminFixtures(otherAdminId));
    const rawToken = await plainSession();

    const foreignRow = await seedAuditRow({
      action: 'product.update',
      entityType: 'Product',
      entityId: product.ids.productId,
      actorId: otherAdminId, // NOT the caller
      beforeJson: { title: 'theirs' },
      afterJson: { title: 'changed' },
    });

    const result = await undoAction({ auditId: foreignRow, idempotencyKey: `undo-${foreignRow}` }, requestFor(rawToken));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('NOT_PERMITTED');
  });

  it('given the edited product was deleted since, when the edit is undone, then it is refused STALE_VERSION', async () => {
    const product = await seedDraft();
    const productId = product.ids.productId;
    const rawToken = await plainSession();

    const edit = await updateProduct(
      { productId, expectedVersion: 1, idempotencyKey: `edit-${productId}`, title: 'Changed' },
      requestFor(rawToken),
    );
    if (!edit.ok) throw new Error('setup edit failed');

    // The product is gone (soft-deleted) — the undo has nothing live to restore onto.
    await consoleDatabase.db.execute(
      sql`UPDATE "Product" SET "deletedAt" = now() WHERE "id" = ${productId}`,
    );

    const result = await undoAction({ auditId: edit.auditId, idempotencyKey: `undo-${productId}` }, requestFor(rawToken));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('STALE_VERSION');
  });
});

/* ------------------------------------------------------------------------------------------------
 * The inherited step-up (canon §6 rule 8) — undoing a guarded change re-demands its guard.
 * ---------------------------------------------------------------------------------------------- */

describe('audit.undo — the inherited step-up', () => {
  it('given a PRICE-guarded row and a session with NO fresh PRICE step-up, when it is undone, then STEP_UP_REQUIRED and nothing is written', async () => {
    const rowId = await seedAuditRow({
      action: GUARDED_FIXTURE_ID,
      entityType: 'VariantPrice',
      entityId: newId(),
      actorId: adminUserId,
    });
    const rawToken = await plainSession(); // google + passkey, but stepUpAt: {}

    const result = await undoAction({ auditId: rowId, idempotencyKey: `undo-${rowId}` }, requestFor(rawToken));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('STEP_UP_REQUIRED');

    // The refusal happened before the one write: no undo row, projection still clean, no alert.
    expect(await readUndoRowFor(rowId)).toBeNull();
    const stillNotUndone = await consoleDatabase.dbUnpooled.transaction((tx) => isUndone(tx, rowId));
    expect(stillNotUndone).toBe(false);
    expect((await readAlertRows(adminUserId)).filter((a) => a.type === 'PRICE_CHANGE')).toHaveLength(0);
  });

  it('given the same PRICE-guarded row and a FRESH PRICE step-up, when it is undone, then it succeeds and writes the undo row', async () => {
    const targetId = newId();
    const rowId = await seedAuditRow({
      action: GUARDED_FIXTURE_ID,
      entityType: 'VariantPrice',
      entityId: targetId,
      actorId: adminUserId,
    });
    const rawToken = await priceSession(); // fresh PRICE step-up clears the inherited demand

    const result = await undoAction({ auditId: rowId, idempotencyKey: `undo-${rowId}` }, requestFor(rawToken));
    expect(result.ok).toBe(true);

    const undoRow = await readUndoRowFor(rowId);
    expect(undoRow).not.toBeNull();
    // The undo row lands on the ORIGINAL entity's type and id, not on `audit.undo`'s AuditLog default.
    expect(undoRow?.entityType).toBe('VariantPrice');
    expect(undoRow?.entityId).toBe(targetId);

    // The undo INHERITED the guarded action's owner alert (canon §6 rule 8) — one PRICE_CHANGE row.
    expect((await readAlertRows(adminUserId)).filter((a) => a.type === 'PRICE_CHANGE')).toHaveLength(1);
  });
});
