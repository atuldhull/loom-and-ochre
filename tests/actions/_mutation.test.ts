import { newId } from '@repo/core';
import { dbUnpooled, pools } from '@repo/db';
import type { Tx } from '@repo/db/human-codes';
import { auditLog, enquiryMessage } from '@repo/db/schema';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { afterAll, describe, expect, it } from 'vitest';

import {
  CapabilityDeniedError,
  createMutation,
  MutationInputInvalidError,
  MutationNotAuditedError,
  type AuditRow,
  type Ctx,
  type MutationDeps,
} from '../../apps/storefront/src/actions/_mutation';

/**
 * Phase 14e §6 — `actions/_mutation` against a REAL Postgres. The four properties that make
 * this the ONE write path (canon §6.3, §6.8, §8 "The one write path"):
 *
 *   1. a successful handler writes its row AND one `AuditLog` row IN THE SAME TRANSACTION;
 *   2. force the audit write to fail and the handler's row is GONE;
 *   3. an input failing the Zod schema NEVER reaches the handler;
 *   4. a `capability: 'public'` action is permitted for an anonymous caller, and the DECISION
 *      is recorded.
 *
 * Each test runs the wrapper's transaction as a SAVEPOINT inside an outer, rolled-back
 * transaction (drizzle nests `transaction()` as a savepoint), so the assertions see committed-
 * to-the-savepoint state and the database is left exactly as it was — including `AuditLog`,
 * which is append-only and could not be cleaned up afterwards if it were really committed.
 */

class Rollback extends Error {}

async function inRollbackTx(fn: (tx: Tx) => Promise<void>): Promise<void> {
  try {
    await dbUnpooled.transaction(async (tx) => {
      await fn(tx);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
}

const NOW = new Date('2026-07-20T12:34:56.000Z');

/** The production `writeAudit`, lifted so a test can wrap or replace it. */
async function writeAudit(tx: Tx, row: AuditRow): Promise<void> {
  await tx.insert(auditLog).values({
    at: row.at,
    actorType: row.actorType,
    actorId: null,
    mode: row.mode,
    entityType: row.entityType,
    entityId: row.entityId,
    action: row.action,
    beforeJson: row.beforeJson ?? null,
    afterJson: row.afterJson ?? null,
    reason: row.reason,
    ip: row.ip,
    userAgent: row.userAgent,
  });
}

function depsOn(tx: Tx, overrides: Partial<MutationDeps> = {}): MutationDeps {
  return {
    database: tx,
    readContext: () => Promise.resolve({ ip: '203.0.113.9', userAgent: 'test-agent/1.0' }),
    now: () => NOW,
    writeAudit,
    ...overrides,
  };
}

const TestSchema = z.object({
  bodyText: z.string().min(1).max(2000),
  senderEmail: z.email(),
});

/**
 * A stand-in for 14f's `enquiry.create`: it writes ONE `EnquiryMessage` — the real table this
 * wrapper exists for — so "the handler's row is gone" is a claim about a real row, not a fixture.
 */
function makeHandler(recordAudit = true, capturedIds: string[] = []) {
  return async function handler(ctx: Ctx, input: z.infer<typeof TestSchema>): Promise<string> {
    const id = newId();
    capturedIds.push(id);
    // `threadId` for a first inbound SUPPORT message: a NEW uuid v7 that the message's own
    // thread reuses (phase 14e §2B — canon #30 gives no other rule).
    const threadId = newId();
    await ctx.tx.insert(enquiryMessage).values({
      id,
      threadType: 'SUPPORT',
      threadId,
      direction: 'INBOUND',
      authorType: 'CUSTOMER',
      bodyText: input.bodyText,
      sentAt: ctx.now,
      senderEmail: input.senderEmail,
      topic: 'Something else',
    });
    if (recordAudit) {
      ctx.audit({
        entityType: 'EnquiryMessage',
        entityId: id,
        afterJson: { topic: 'Something else' },
      });
    }
    return id;
  };
}

async function countRows(tx: Tx, id: string): Promise<number> {
  const result = await tx.execute(
    sql`SELECT count(*)::int AS n FROM "EnquiryMessage" WHERE "id" = ${id}`,
  );
  return Number((result.rows as { n: number }[])[0]?.n ?? 0);
}

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('mutation() — authz -> validate -> transact -> audit (§2A)', () => {
  it('given a successful handler, then its row AND one AuditLog row exist, written in the same transaction', async () => {
    await inRollbackTx(async (tx) => {
      const ids: string[] = [];
      const run = createMutation(depsOn(tx))(
        { name: 'enquiry.create', capability: 'public', schema: TestSchema, rateLimit: 'CONTACT' },
        makeHandler(true, ids),
      );

      const id = await run({
        bodyText: 'Is the indigo closer to ink?',
        senderEmail: 'meera@example.com',
      });
      expect(ids).toEqual([id]);
      expect(await countRows(tx, id)).toBe(1);

      const audits = await tx
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.entityId, id), eq(auditLog.entityType, 'EnquiryMessage')));
      expect(audits).toHaveLength(1);
      const row = audits[0];
      expect(row?.action).toBe('enquiry.create');
      expect(row?.actorType).toBe('CUSTOMER');
      expect(row?.mode).toBe('STOREFRONT');
      // An anonymous visitor has no AdminUser and no Customer row.
      expect(row?.actorId).toBeNull();
      expect(row?.ip).toBe('203.0.113.9');
      expect(row?.userAgent).toBe('test-agent/1.0');
      expect(row?.at?.toISOString()).toBe(NOW.toISOString());
    });
  });

  it('given a public capability and an anonymous caller, then it is ALLOWED and the decision is recorded (§6)', async () => {
    await inRollbackTx(async (tx) => {
      const ids: string[] = [];
      const run = createMutation(depsOn(tx))(
        { name: 'enquiry.create', capability: 'public', schema: TestSchema, rateLimit: 'CONTACT' },
        makeHandler(true, ids),
      );
      const id = await run({ bodyText: 'Hello', senderEmail: 'meera@example.com' });
      const audits = await tx.select().from(auditLog).where(eq(auditLog.entityId, id));
      const after = audits[0]?.afterJson as { authorization?: Record<string, unknown> } | null;
      expect(after?.authorization).toEqual({
        capability: 'public',
        decision: 'ALLOW',
        actorType: 'CUSTOMER',
        mode: 'STOREFRONT',
      });
    });
  });

  it('given a capability that is not public, then it is DENIED before anything is validated or written', () => {
    // No transaction and no database: DEFAULT DENY fires when the action is DEFINED, so an
    // action carrying a capability we do not understand cannot even come into existence.
    let handlerRan = false;
    const define = () =>
      createMutation(depsOn(null as unknown as Tx))(
        // The forged/future value a client or a future phase might supply.
        { name: 'product.update', capability: 'product.update' as 'public', schema: TestSchema, rateLimit: 'CONTACT' },
        () => {
          handlerRan = true;
          return Promise.resolve('never');
        },
      );
    expect(define).toThrow(CapabilityDeniedError);
    expect(handlerRan).toBe(false);
  });

  it('given an input failing the schema, then the handler NEVER runs and nothing is written', async () => {
    await inRollbackTx(async (tx) => {
      const ids: string[] = [];
      const run = createMutation(depsOn(tx))(
        { name: 'enquiry.create', capability: 'public', schema: TestSchema, rateLimit: 'CONTACT' },
        makeHandler(true, ids),
      );

      const countAll = async () => {
        const result = await tx.execute(sql`SELECT count(*)::int AS n FROM "EnquiryMessage"`);
        return Number((result.rows as { n: number }[])[0]?.n ?? 0);
      };
      const before = await countAll();

      // A server action is a PUBLIC HTTP ENDPOINT: the payload's very shape is forged.
      for (const hostile of [
        { bodyText: '', senderEmail: 'meera@example.com' },
        { bodyText: 'hi', senderEmail: 'not-an-email' },
        { bodyText: 'x'.repeat(2001), senderEmail: 'meera@example.com' },
        'a bare string',
        null,
        undefined,
        42,
        [],
        { bodyText: ['array'], senderEmail: 'meera@example.com' },
        { senderEmail: 'meera@example.com' },
      ]) {
        const outcome = await run(hostile).catch((error: unknown) => error);
        expect(outcome).toBeInstanceOf(MutationInputInvalidError);
        expect((outcome as MutationInputInvalidError).code).toBe('MUTATION_INPUT_INVALID');
      }

      expect(ids).toEqual([]); // the handler never ran, once
      expect(await countAll()).toBe(before); // and nothing was written, ever
    });
  });

  it('given extra client-supplied keys, then the schema STRIPS them — they are never honoured', async () => {
    await inRollbackTx(async (tx) => {
      const ids: string[] = [];
      const run = createMutation(depsOn(tx))(
        { name: 'enquiry.create', capability: 'public', schema: TestSchema, rateLimit: 'CONTACT' },
        makeHandler(true, ids),
      );
      const id = await run({
        bodyText: 'Hello',
        senderEmail: 'meera@example.com',
        capability: 'product.update',
        actorType: 'OWNER',
        mode: 'CONSOLE',
      });
      expect(typeof id).toBe('string');
      const audits = await tx.select().from(auditLog).where(eq(auditLog.entityId, id));
      // The forged capability/actor/mode reached neither the handler nor the ledger.
      expect(audits[0]?.actorType).toBe('CUSTOMER');
      expect(audits[0]?.mode).toBe('STOREFRONT');
      const after = audits[0]?.afterJson as { authorization: { capability: string } };
      expect(after.authorization.capability).toBe('public');
    });
  });

  it('given a client-supplied ip in the payload, then the audit row uses the SERVER context and ignores it', async () => {
    await inRollbackTx(async (tx) => {
      const run = createMutation(depsOn(tx))(
        { name: 'enquiry.create', capability: 'public', schema: TestSchema, rateLimit: 'CONTACT' },
        makeHandler(),
      );
      const id = await run({
        bodyText: 'Hello',
        senderEmail: 'meera@example.com',
        ip: '198.51.100.66',
        userAgent: 'forged',
      });
      const audits = await tx.select().from(auditLog).where(eq(auditLog.entityId, id));
      expect(audits[0]?.ip).toBe('203.0.113.9');
      expect(audits[0]?.userAgent).toBe('test-agent/1.0');
    });
  });
});

describe('if the audit write fails, the mutation fails (canon §6.8, §5 AC 2)', () => {
  it('given an audit writer that throws, then the handler row is GONE', async () => {
    await inRollbackTx(async (tx) => {
      const ids: string[] = [];
      const run = createMutation(
        depsOn(tx, { writeAudit: () => Promise.reject(new Error('AuditLog insert refused')) }),
      )(
        { name: 'enquiry.create', capability: 'public', schema: TestSchema, rateLimit: 'CONTACT' },
        makeHandler(true, ids),
      );

      await expect(run({ bodyText: 'Hello', senderEmail: 'meera@example.com' })).rejects.toThrow(
        'AuditLog insert refused',
      );
      expect(ids).toHaveLength(1);
      // The handler DID insert. The transaction rolled back, so the row is not there.
      expect(await countRows(tx, ids[0] ?? '')).toBe(0);
    });
  });

  it('given a REAL audit insert that Postgres refuses, then the handler row is GONE (no injected fake)', async () => {
    await inRollbackTx(async (tx) => {
      const ids: string[] = [];
      const run = createMutation(
        // A genuinely invalid AuditLog row: entityId is `uuid NOT NULL` and this is not a uuid,
        // so Postgres itself refuses the insert (22P02) inside the same transaction.
        depsOn(tx, {
          writeAudit: (innerTx, row) => writeAudit(innerTx, { ...row, entityId: 'not-a-uuid' }),
        }),
      )(
        { name: 'enquiry.create', capability: 'public', schema: TestSchema, rateLimit: 'CONTACT' },
        makeHandler(true, ids),
      );

      await expect(run({ bodyText: 'Hello', senderEmail: 'meera@example.com' })).rejects.toThrow();
      expect(await countRows(tx, ids[0] ?? '')).toBe(0);
    });
  });

  it('given a handler that records NO audit entry, then the mutation is refused and its row is GONE', async () => {
    await inRollbackTx(async (tx) => {
      const ids: string[] = [];
      const run = createMutation(depsOn(tx))(
        { name: 'enquiry.create', capability: 'public', schema: TestSchema, rateLimit: 'CONTACT' },
        makeHandler(false, ids),
      );
      await expect(
        run({ bodyText: 'Hello', senderEmail: 'meera@example.com' }),
      ).rejects.toBeInstanceOf(MutationNotAuditedError);
      expect(await countRows(tx, ids[0] ?? '')).toBe(0);
    });
  });
});
