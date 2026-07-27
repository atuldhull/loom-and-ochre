import { pools } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * Integration, real Postgres, no mocks (canon §8, Tests): DM-05 is enforced by the DATABASE —
 * grants for the app role, a trigger for the owner — and a grant cannot be proven against a
 * mock. Each test runs inside a transaction it rolls back, so the suite is re-runnable.
 *
 * `SET LOCAL ROLE` reverts on rollback, which keeps the role change scoped to the test.
 */

type PgError = Error & { code?: string };

async function inRolledBackTransaction(
  run: (query: (sql: string) => Promise<unknown>) => Promise<void>,
) {
  const client = await pools.poolUnpooled.connect();
  try {
    await client.query('BEGIN');
    await run((sql) => client.query(sql));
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

describe('AuditLog is append-only — the app-role path (grants, SQLSTATE 42501)', () => {
  it('given role bua_app, when INSERTing, then it succeeds (AC 3)', async () => {
    await inRolledBackTransaction(async (query) => {
      await query('SET LOCAL ROLE bua_app');
      await expect(query(INSERT_ROW)).resolves.toBeDefined();
    });
  });

  it('given role bua_app, when UPDATEing, then permission is denied with 42501 (AC 4)', async () => {
    await inRolledBackTransaction(async (query) => {
      await query('SET LOCAL ROLE bua_app');
      try {
        await query(`UPDATE "AuditLog" SET "action" = 'x'`);
        expect.unreachable('UPDATE as bua_app must be refused.');
      } catch (error) {
        expect((error as PgError).code).toBe('42501');
        expect((error as PgError).message).toContain('permission denied');
      }
    });
  });

  it('given role bua_app, when DELETEing, then permission is denied with 42501 (AC 5)', async () => {
    await inRolledBackTransaction(async (query) => {
      await query('SET LOCAL ROLE bua_app');
      try {
        await query(`DELETE FROM "AuditLog"`);
        expect.unreachable('DELETE as bua_app must be refused.');
      } catch (error) {
        expect((error as PgError).code).toBe('42501');
      }
    });
  });

  it('given role bua_app, when TRUNCATEing, then permission is denied with 42501 (AC 5)', async () => {
    await inRolledBackTransaction(async (query) => {
      await query('SET LOCAL ROLE bua_app');
      try {
        await query(`TRUNCATE "AuditLog"`);
        expect.unreachable('TRUNCATE as bua_app must be refused.');
      } catch (error) {
        expect((error as PgError).code).toBe('42501');
      }
    });
  });
});

describe('AuditLog is append-only — the OWNER path (the trigger, because grants do not bind the owner)', () => {
  it('given the table owner and an existing row, when UPDATEing, then the trigger raises AUDIT_LOG_APPEND_ONLY (AC 4)', async () => {
    await inRolledBackTransaction(async (query) => {
      await query(INSERT_ROW); // a row UPDATE must target — a zero-row UPDATE fires no ROW trigger
      try {
        await query(`UPDATE "AuditLog" SET "action" = 'x'`);
        expect.unreachable('UPDATE as owner must be refused by the trigger.');
      } catch (error) {
        expect((error as PgError).message).toContain('AUDIT_LOG_APPEND_ONLY');
        expect((error as PgError).code).toBe('P0001'); // raise_exception
      }
    });
  });

  it('given the table owner and an existing row, when DELETEing, then the trigger raises (AC 5)', async () => {
    await inRolledBackTransaction(async (query) => {
      await query(INSERT_ROW);
      try {
        await query(`DELETE FROM "AuditLog"`);
        expect.unreachable('DELETE as owner must be refused by the trigger.');
      } catch (error) {
        expect((error as PgError).message).toContain('AUDIT_LOG_APPEND_ONLY');
      }
    });
  });

  it('given the table owner, when TRUNCATEing, then the statement-level trigger raises (AC 5)', async () => {
    await inRolledBackTransaction(async (query) => {
      try {
        await query(`TRUNCATE "AuditLog"`);
        expect.unreachable('TRUNCATE as owner must be refused by the trigger.');
      } catch (error) {
        expect((error as PgError).message).toContain('AUDIT_LOG_APPEND_ONLY');
      }
    });
  });
});
