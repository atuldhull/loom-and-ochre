import { money, newId } from '@repo/core';
import { AuditPayloadNotSerialisableError } from '@repo/core/audit';
import { dbUnpooled, pools } from '@repo/db';
import type { Tx } from '@repo/db/human-codes';
import {
  findByIdempotencyKey,
  insertAuditRow,
  UnauthenticatedDenialNotLoggedError,
  type NewAuditRow,
} from '@repo/db/repositories/audit';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

import { withAudit, withDenialAudit } from '../../apps/console/src/actions/_kernel/audit';

/**
 * Phase 32b — the ledger, against a REAL Postgres (docker-compose.dev.yml). No mocked database
 * anywhere in this file, deliberately: every claim below is a claim about Postgres — a trigger,
 * a partial unique index, `ON CONFLICT DO NOTHING`, and a rollback that takes the entity row
 * with it — and a mock proves none of them (canon §8, Tests).
 *
 * `RateLimitCounter` stands in for "the entity" in the transaction tests: it is the only table
 * in the schema with no foreign key and no trigger, so a failure here is always the ledger's
 * and never a fixture's.
 */

const TEST_ENTITY_TYPE = 'AuditLedgerSpec';

/** Rolls the transaction back whatever happens, so the suite is re-runnable. */
class Rollback extends Error {}

async function inRolledBackTransaction<T>(run: (tx: Tx) => Promise<T>): Promise<T> {
  let result!: T;
  try {
    await dbUnpooled.transaction(async (tx) => {
      result = await run(tx);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
  return result;
}

/** Runs `run` in a transaction that always rolls back, and returns whatever it threw. */
async function errorFromTransaction(run: (tx: Tx) => Promise<void>): Promise<unknown> {
  try {
    await dbUnpooled.transaction(async (tx) => {
      await run(tx);
      throw new Rollback();
    });
  } catch (error) {
    return error instanceof Rollback ? null : error;
  }
  return null;
}

/**
 * Drizzle wraps a driver error in a `DrizzleQueryError` whose own message is the SQL. The
 * Postgres token — `AUDIT_LOG_APPEND_ONLY`, or the index name on a unique violation — is on the
 * `cause`, so the whole chain is flattened before asserting on it.
 */
function messageChain(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  while (current instanceof Error) {
    parts.push(current.message);
    current = current.cause;
  }
  return parts.join(' | ') || String(error);
}

function auditRowFixture(overrides: Partial<NewAuditRow> = {}): NewAuditRow {
  return {
    id: newId(),
    at: new Date(),
    actorType: 'OWNER',
    actorId: newId(),
    mode: 'CONSOLE',
    entityType: TEST_ENTITY_TYPE,
    entityId: newId(),
    action: 'spec.write',
    beforeJson: null,
    afterJson: null,
    reason: null,
    ip: null,
    userAgent: null,
    undoesAuditId: null,
    idempotencyKey: null,
    ...overrides,
  };
}

/**
 * Counted for THIS spec's own actor, never `count(*)` over the whole table.
 *
 * `"AuditLog"` is append-only and has no `DELETE` grant, so every row any other spec writes
 * stays there forever — and vitest runs the projects in parallel. A whole-table count taken
 * before and after therefore measures the rest of the suite, not this test, and fails the moment
 * anything else commits a row in between (it did: 15580 ≠ 15579). Scoping to a uuid this test
 * minted proves exactly what AC 5 asks — ZERO new ledger rows from the rolled-back mutation —
 * and cannot be moved by a neighbour.
 */
async function countAuditRowsForActor(actorId: string): Promise<number> {
  const result = await dbUnpooled.execute(
    sql`SELECT count(*)::int AS "n" FROM "AuditLog" WHERE "actorId" = ${actorId}`,
  );
  return (result.rows as unknown as ReadonlyArray<{ n: number }>)[0]!.n;
}

async function countCounterRows(bucketKey: string): Promise<number> {
  const result = await dbUnpooled.execute(
    sql`SELECT count(*)::int AS "n" FROM "RateLimitCounter" WHERE "bucketKey" = ${bucketKey}`,
  );
  return (result.rows as unknown as ReadonlyArray<{ n: number }>)[0]!.n;
}

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('AuditLog is still append-only AFTER migration 0024 (AC 2)', () => {
  it('given a row exists, when UPDATEing it, then AUDIT_LOG_APPEND_ONLY is raised', async () => {
    const error = await errorFromTransaction(async (tx) => {
      await insertAuditRow(tx, auditRowFixture());
      await tx.execute(sql`UPDATE "AuditLog" SET "action" = 'x'`);
    });

    // The stable TOKEN, never the prose around it (§1).
    expect(messageChain(error)).toContain('AUDIT_LOG_APPEND_ONLY');
  });

  it('given a row exists, when DELETEing it, then AUDIT_LOG_APPEND_ONLY is raised', async () => {
    const error = await errorFromTransaction(async (tx) => {
      await insertAuditRow(tx, auditRowFixture());
      await tx.execute(sql`DELETE FROM "AuditLog"`);
    });

    expect(messageChain(error)).toContain('AUDIT_LOG_APPEND_ONLY');
  });

  it('given the new columns, when UPDATEing only "dedupeKey", then it is still refused', async () => {
    const error = await errorFromTransaction(async (tx) => {
      await insertAuditRow(tx, auditRowFixture());
      await tx.execute(sql`UPDATE "AuditLog" SET "dedupeKey" = 'x'`);
    });

    expect(messageChain(error)).toContain('AUDIT_LOG_APPEND_ONLY');
  });
});

describe("withAudit() writes ONE row inside the caller's transaction (AC 4)", () => {
  it('given an entity write, when the transaction commits, then exactly one AuditLog row exists', async () => {
    const bucketKey = `spec:audit-ledger:${newId()}`;
    const entityId = newId();

    const auditId = await dbUnpooled.transaction(async (tx) => {
      await tx.execute(sql`
        INSERT INTO "RateLimitCounter" ("bucketKey", "windowStart", "count")
        VALUES (${bucketKey}, now(), 1)
      `);
      return withAudit(tx, {
        at: new Date(),
        actorType: 'OWNER',
        actorId: newId(),
        mode: 'CONSOLE',
        entityType: TEST_ENTITY_TYPE,
        entityId,
        action: 'spec.commit',
        afterJson: { count: 1 },
      });
    });

    const rows = await dbUnpooled.execute(
      sql`SELECT "id", "action" FROM "AuditLog" WHERE "entityId" = ${entityId}`,
    );
    expect(rows.rows).toHaveLength(1);
    expect((rows.rows as unknown as ReadonlyArray<{ id: string }>)[0]!.id).toBe(auditId);
    expect(await countCounterRows(bucketKey)).toBe(1);

    // The counter is a fixture, not history, so it is cleaned up. The AuditLog row is NOT:
    // there is no DELETE grant and there never will be (SEC-246).
    await dbUnpooled.execute(sql`DELETE FROM "RateLimitCounter" WHERE "bucketKey" = ${bucketKey}`);
  });

  it('given the transaction has not committed, then the row is invisible outside it', async () => {
    const entityId = newId();

    await inRolledBackTransaction(async (tx) => {
      await withAudit(tx, {
        at: new Date(),
        actorType: 'OWNER',
        actorId: newId(),
        mode: 'CONSOLE',
        entityType: TEST_ENTITY_TYPE,
        entityId,
        action: 'spec.uncommitted',
      });
      const inside = await tx.execute(
        sql`SELECT count(*)::int AS "n" FROM "AuditLog" WHERE "entityId" = ${entityId}`,
      );
      expect((inside.rows as unknown as ReadonlyArray<{ n: number }>)[0]!.n).toBe(1);
    });

    const outside = await dbUnpooled.execute(
      sql`SELECT count(*)::int AS "n" FROM "AuditLog" WHERE "entityId" = ${entityId}`,
    );
    expect((outside.rows as unknown as ReadonlyArray<{ n: number }>)[0]!.n).toBe(0);
  });
});

describe('a forced audit failure rolls the entity mutation back (AC 5 — GATE-11, DM-05)', () => {
  it('given the audit write throws, then zero entity rows AND zero AuditLog rows are added', async () => {
    const bucketKey = `spec:audit-ledger:${newId()}`;
    const actorId = newId();
    const auditRowsBefore = await countAuditRowsForActor(actorId);
    expect(auditRowsBefore).toBe(0);

    let thrown: unknown = null;
    try {
      await dbUnpooled.transaction(async (tx) => {
        await tx.execute(sql`
          INSERT INTO "RateLimitCounter" ("bucketKey", "windowStart", "count")
          VALUES (${bucketKey}, now(), 1)
        `);
        // A bare bigint has lost the currency that made it money (canon §6 rule 1). The ledger
        // refuses to write it down, and — because there is no catch anywhere in withAudit —
        // the counter row above goes with it.
        await withAudit(tx, {
          at: new Date(),
          actorType: 'OWNER',
          actorId,
          mode: 'CONSOLE',
          entityType: TEST_ENTITY_TYPE,
          entityId: newId(),
          action: 'spec.rollback',
          afterJson: { priceMinor: 840000n },
        });
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(AuditPayloadNotSerialisableError);
    expect(await countCounterRows(bucketKey)).toBe(0);
    expect(await countAuditRowsForActor(actorId)).toBe(auditRowsBefore);
  });
});

describe('SEC-228 — identical denials collapse to ONE row (AC 6)', () => {
  it('given 10,000 identical denial inserts in one minute, then exactly one row exists', async () => {
    const actorId = newId();
    const deniedAction = 'product.updatePrice';

    const rows = await inRolledBackTransaction(async (tx) => {
      // 1. The real repository function, called repeatedly. Fifty round trips, not ten thousand:
      //    the driver reaches this database over a WebSocket proxy at ~15 ms a statement, so
      //    10,000 sequential calls would take about three minutes and prove nothing extra. What
      //    matters is that the SECOND call already collapses.
      for (let i = 0; i < 50; i++) {
        await withDenialAudit(tx, {
          at: new Date(),
          actorType: 'OWNER',
          actorId,
          mode: 'CONSOLE',
          entityType: TEST_ENTITY_TYPE,
          entityId: newId(),
          action: 'admin.actionDenied',
          deniedAction,
          afterJson: { action: deniedAction },
        });
      }

      // 2. The full ten thousand, as ONE set-based statement whose row shape, dedupe key and
      //    `ON CONFLICT DO NOTHING` are character-for-character `insertDenialRow`'s. `now()` is
      //    the transaction timestamp, so all 10,050 attempts share one minute by construction
      //    and the test cannot flake on a minute boundary.
      await tx.execute(sql`
        INSERT INTO "AuditLog" (
          "id", "at", "actorType", "actorId", "mode", "entityType", "entityId", "action",
          "dedupeKey"
        )
        SELECT
          gen_random_uuid(), now(), CAST('OWNER' AS "actor_type"), CAST(${actorId} AS uuid),
          CAST('CONSOLE' AS "audit_mode"), ${TEST_ENTITY_TYPE}, gen_random_uuid(),
          'admin.actionDenied',
          'denial:' || CAST(${actorId} AS text)
            || ':' || CAST(${deniedAction} AS text)
            || ':' || CAST(date_trunc('minute', now()) AS text)
        FROM generate_series(1, 10000)
        ON CONFLICT DO NOTHING
      `);

      const result = await tx.execute(sql`
        SELECT count(*)::int AS "n" FROM "AuditLog"
        WHERE "dedupeKey" LIKE ${`denial:${actorId}:%`}
      `);
      return (result.rows as unknown as ReadonlyArray<{ n: number }>)[0]!.n;
    });

    expect(rows).toBe(1);
  });

  it('given a different denied action for the same actor and minute, then a second row is written', async () => {
    const actorId = newId();

    const rows = await inRolledBackTransaction(async (tx) => {
      for (const deniedAction of ['product.updatePrice', 'order.refund']) {
        await withDenialAudit(tx, {
          at: new Date(),
          actorType: 'OWNER',
          actorId,
          mode: 'CONSOLE',
          entityType: TEST_ENTITY_TYPE,
          entityId: newId(),
          action: 'admin.actionDenied',
          deniedAction,
        });
      }
      const result = await tx.execute(sql`
        SELECT count(*)::int AS "n" FROM "AuditLog"
        WHERE "dedupeKey" LIKE ${`denial:${actorId}:%`}
      `);
      return (result.rows as unknown as ReadonlyArray<{ n: number }>)[0]!.n;
    });

    expect(rows).toBe(2);
  });

  it('given no actor at all, then nothing is written — an anonymous denial is counted, not logged', async () => {
    const error = await errorFromTransaction(async (tx) => {
      await withDenialAudit(tx, {
        at: new Date(),
        actorType: 'SYSTEM',
        actorId: null,
        mode: 'SYSTEM',
        entityType: TEST_ENTITY_TYPE,
        entityId: newId(),
        action: 'admin.actionDenied',
        deniedAction: 'product.updatePrice',
      });
    });

    expect(error).toBeInstanceOf(UnauthenticatedDenialNotLoggedError);
  });
});

describe('the idempotency index is scoped per (actorId, action, key) (AC 7)', () => {
  it('given the same key for a different actor or a different action, then both rows are written', async () => {
    const key = `idem-${newId()}`;
    const actorA = newId();
    const actorB = newId();

    const count = await inRolledBackTransaction(async (tx) => {
      await insertAuditRow(
        tx,
        auditRowFixture({ actorId: actorA, action: 'a', idempotencyKey: key }),
      );
      // Same key, different actor — a correlation value is not a privilege.
      await insertAuditRow(
        tx,
        auditRowFixture({ actorId: actorB, action: 'a', idempotencyKey: key }),
      );
      // Same key, same actor, different action — different piece of work.
      await insertAuditRow(
        tx,
        auditRowFixture({ actorId: actorA, action: 'b', idempotencyKey: key }),
      );

      const result = await tx.execute(
        sql`SELECT count(*)::int AS "n" FROM "AuditLog" WHERE "idempotencyKey" = ${key}`,
      );
      return (result.rows as unknown as ReadonlyArray<{ n: number }>)[0]!.n;
    });

    expect(count).toBe(3);
  });

  it('given the SAME actor, action and key twice, then the unique index refuses the second', async () => {
    const key = `idem-${newId()}`;
    const actorId = newId();

    const error = await errorFromTransaction(async (tx) => {
      await insertAuditRow(tx, auditRowFixture({ actorId, action: 'a', idempotencyKey: key }));
      await insertAuditRow(tx, auditRowFixture({ actorId, action: 'a', idempotencyKey: key }));
    });

    expect(messageChain(error)).toContain('uq_auditlog_idempotencykey');
  });

  it('given a stored key, when another actor looks it up, then they get nothing', async () => {
    const key = `idem-${newId()}`;
    const actorId = newId();
    const stranger = newId();

    const found = await inRolledBackTransaction(async (tx) => {
      const row = auditRowFixture({ actorId, action: 'product.updatePrice', idempotencyKey: key });
      await insertAuditRow(tx, row);

      const mine = await findByIdempotencyKey(tx, {
        actorId,
        action: 'product.updatePrice',
        idempotencyKey: key,
      });
      const theirs = await findByIdempotencyKey(tx, {
        actorId: stranger,
        action: 'product.updatePrice',
        idempotencyKey: key,
      });
      const otherAction = await findByIdempotencyKey(tx, {
        actorId,
        action: 'product.delete',
        idempotencyKey: key,
      });

      return { mine, theirs, otherAction, expectedId: row.id };
    });

    expect(found.mine?.id).toBe(found.expectedId);
    expect(found.theirs).toBeNull();
    expect(found.otherAction).toBeNull();
  });
});

describe('money and redaction survive the round trip into jsonb (AC 8)', () => {
  it('given a Money above 2^53, then it round-trips exactly as { minor: string, currency }', async () => {
    const entityId = newId();

    const stored = await inRolledBackTransaction(async (tx) => {
      await withAudit(tx, {
        at: new Date(),
        actorType: 'OWNER',
        actorId: newId(),
        mode: 'CONSOLE',
        entityType: TEST_ENTITY_TYPE,
        entityId,
        action: 'spec.money',
        // 2^53 + 1 — the first integer a JS `number` cannot represent (DM-01).
        beforeJson: { price: money(9007199254740993n, 'INR') },
        afterJson: { price: money(9007199254740994n, 'INR') },
      });

      const result = await tx.execute(
        sql`SELECT "beforeJson", "afterJson" FROM "AuditLog" WHERE "entityId" = ${entityId}`,
      );
      return (
        result.rows as unknown as ReadonlyArray<{
          beforeJson: { price: { minor: string; currency: string } };
          afterJson: { price: { minor: string; currency: string } };
        }>
      )[0]!;
    });

    expect(stored.beforeJson.price).toEqual({ minor: '9007199254740993', currency: 'INR' });
    expect(stored.afterJson.price).toEqual({ minor: '9007199254740994', currency: 'INR' });
  });

  it('given secrets and PII in the payload, then each is present as [redacted] and none of the values reaches the row (SEC-248)', async () => {
    const entityId = newId();

    const stored = await inRolledBackTransaction(async (tx) => {
      await withAudit(tx, {
        at: new Date(),
        actorType: 'OWNER',
        actorId: newId(),
        mode: 'CONSOLE',
        entityType: TEST_ENTITY_TYPE,
        entityId,
        action: 'spec.redaction',
        afterJson: {
          label: 'Aarti’s phone',
          sessionToken: 'sess-must-never-appear',
          credentialPublicKey: 'pk-must-never-appear',
          recoveryCode: 'rec-must-never-appear',
          pepper: 'pep-must-never-appear',
          email: 'aarti-must-never-appear@example.com',
          nested: { attestationObject: 'att-must-never-appear', keptCount: 3 },
        },
      });

      const result = await tx.execute(
        sql`SELECT "afterJson"::text AS "raw", "afterJson" AS "parsed"
            FROM "AuditLog" WHERE "entityId" = ${entityId}`,
      );
      return (
        result.rows as unknown as ReadonlyArray<{ raw: string; parsed: Record<string, unknown> }>
      )[0]!;
    });

    // Present, not dropped: a missing key and a redacted key mean different things.
    expect(stored.parsed).toMatchObject({
      label: 'Aarti’s phone',
      sessionToken: '[redacted]',
      credentialPublicKey: '[redacted]',
      recoveryCode: '[redacted]',
      pepper: '[redacted]',
      email: '[redacted]',
      nested: { attestationObject: '[redacted]', keptCount: 3 },
    });
    expect(stored.raw).not.toContain('must-never-appear');
  });
});
