import { pools } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * AC 6: the AuditLog carries `undoesAuditId` and does NOT carry the mutable-flag erratum
 * (`isUndone`) or any of the update/soft-delete machinery — a column that can only ever be
 * changed by an UPDATE is a column that can never be changed on an append-only table.
 */
afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('AuditLog columns (AC 6)', () => {
  it('given information_schema, when queried, then undoesAuditId exists and the forbidden columns do not', async () => {
    const result = (await pools.poolUnpooled.query(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'AuditLog'`,
    )) as { rows: { column_name: string }[] };
    const columns = result.rows.map((r) => r.column_name);

    expect(columns).toContain('undoesAuditId');

    for (const forbidden of [
      'isUndone',
      'updatedAt',
      'deletedAt',
      'deletedBy',
      'deleteReason',
      'version',
    ]) {
      expect(columns).not.toContain(forbidden);
    }

    // The full expected shape, so an accidental extra column is also caught. Phase 32b added
    // the last two: `dedupeKey` (SEC-228's denial collapse) and `idempotencyKey` (05 §10.3's
    // replay correlation). Both are NULLABLE and neither is a mutable flag — an undo is still
    // a NEW row, and "has this been undone?" is still a projection (canon §6 rule 8).
    expect([...columns].sort()).toEqual(
      [
        'id',
        'createdAt',
        'at',
        'actorType',
        'actorId',
        'mode',
        'entityType',
        'entityId',
        'action',
        'beforeJson',
        'afterJson',
        'reason',
        'ip',
        'userAgent',
        'undoesAuditId',
        'dedupeKey',
        'idempotencyKey',
      ].sort(),
    );
  });
});
