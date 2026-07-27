import { pools } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * Phase 5a AC 8 — AFTER migration 0010 (the canon #35 reconciliation), the AuditLog is
 * still exactly what DM-05 demands: `undoesAuditId` present, the mutable-flag pair gone,
 * and append-only enforced by BOTH mechanisms — the trigger (binds the owner) and the
 * grants (bind bua_app). Phase 3's audit-log tests still run beside this file; this one
 * exists to prove 0010 changed nothing it must not.
 */

type PgError = Error & { code?: string };

async function query<Row>(text: string, params: unknown[] = []): Promise<Row[]> {
  const result = await pools.poolUnpooled.query(text, params);
  return result.rows as Row[];
}

async function inRolledBackTransaction(
  run: (q: (text: string) => Promise<unknown>) => Promise<void>,
) {
  const client = await pools.poolUnpooled.connect();
  try {
    await client.query('BEGIN');
    await run((text) => client.query(text));
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

const INSERT_ROW = `INSERT INTO "AuditLog" ("id", "at", "actorType", "mode", "entityType", "entityId", "action")
   VALUES (gen_random_uuid(), now(), 'SYSTEM', 'SYSTEM', 'Test', gen_random_uuid(), 'test.create')`;

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('the canon #35 shape after 0010 (AC 8)', () => {
  it('given information_schema, when read, then undoesAuditId exists and isUndone / undoneByAuditId do not', async () => {
    const rows = await query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'AuditLog'`,
    );
    const columns = rows.map((r) => r.column_name);
    expect(columns).toContain('undoesAuditId');
    expect(columns).not.toContain('isUndone');
    expect(columns).not.toContain('undoneByAuditId');
  });

  it('given pg_indexes, when read, then the undoesAuditId projection index still exists (phase 3’s name — no duplicate idx_* twin was added)', async () => {
    const rows = await query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes
       WHERE schemaname = 'public' AND tablename = 'AuditLog'
         AND indexdef LIKE '%undoesAuditId%'`,
    );
    expect(rows.map((r) => r.indexname)).toEqual(['AuditLog_undoes_idx']);
  });
});

describe('append-only still holds after the DDL (AC 8 — DM-05)', () => {
  it('given the table owner, when UPDATEing a row, then the trigger still raises AUDIT_LOG_APPEND_ONLY', async () => {
    await inRolledBackTransaction(async (q) => {
      await q(INSERT_ROW);
      try {
        await q(`UPDATE "AuditLog" SET "action" = 'x'`);
        expect.unreachable('UPDATE as owner must be refused by the trigger.');
      } catch (error) {
        expect((error as PgError).message).toContain('AUDIT_LOG_APPEND_ONLY');
        expect((error as PgError).code).toBe('P0001');
      }
    });
  });

  it('given role bua_app, when UPDATEing, then permission is still denied with 42501', async () => {
    await inRolledBackTransaction(async (q) => {
      await q('SET LOCAL ROLE bua_app');
      try {
        await q(`UPDATE "AuditLog" SET "action" = 'x'`);
        expect.unreachable('UPDATE as bua_app must be refused.');
      } catch (error) {
        expect((error as PgError).code).toBe('42501');
      }
    });
  });

  it('given the table owner, when DELETEing a row, then the trigger still raises', async () => {
    await inRolledBackTransaction(async (q) => {
      await q(INSERT_ROW);
      try {
        await q(`DELETE FROM "AuditLog"`);
        expect.unreachable('DELETE as owner must be refused by the trigger.');
      } catch (error) {
        expect((error as PgError).message).toContain('AUDIT_LOG_APPEND_ONLY');
      }
    });
  });
});
