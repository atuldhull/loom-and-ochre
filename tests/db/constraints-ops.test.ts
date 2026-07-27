import { newId } from '@repo/core';
import { pools } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * Phase 5a AC 7 — the ops/admin UNIQUEs, proven against the REAL database with the app not
 * running: each case asserts the POSTGRES error code (23505) and the constraint NAME the
 * server reports, never a generic JS throw. Parallel-safe: uuid-suffixed values, rows
 * deleted by id in finally.
 */

type PgError = Error & { code?: string; constraint?: string };

async function query<Row>(text: string, params: unknown[] = []): Promise<Row[]> {
  const result = await pools.poolUnpooled.query(text, params);
  return result.rows as Row[];
}

async function expectUniqueViolation(
  constraintName: string,
  text: string,
  params: unknown[],
): Promise<void> {
  let caught: PgError | undefined;
  try {
    await query(text, params);
  } catch (error) {
    caught = error as PgError;
  }
  expect(caught, `expected Postgres to refuse via ${constraintName}`).toBeDefined();
  expect(caught?.code).toBe('23505');
  expect(caught?.constraint, caught?.message).toBe(constraintName);
}

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('WebhookEvent replay is a no-op at the DATABASE (AC 7 — canon #37, PRD §20.4.8)', () => {
  it('given a stored gateway event, when the same externalEventId arrives again, then 23505 via uq_webhook_event_external_event_id — the constraint that stops a double refund from a replayed webhook', async () => {
    const id = newId();
    const externalEventId = `evt_${newId()}`;
    const INSERT = `INSERT INTO "WebhookEvent" ("id", "source", "externalEventId", "payloadJson", "attempts")
                    VALUES ($1, 'RAZORPAY', $2, '{"event":"payment.captured"}'::jsonb, 0)`;
    try {
      await query(INSERT, [id, externalEventId]);
      await expectUniqueViolation('uq_webhook_event_external_event_id', INSERT, [
        newId(),
        externalEventId,
      ]);
    } finally {
      await query(`DELETE FROM "WebhookEvent" WHERE "id" = $1`, [id]);
    }
  });
});

describe('AdminUser googleSubject is unique (AC 7 — canon #33, D5)', () => {
  it('given an AdminUser, when a second row claims the same googleSubject, then 23505 via uq_admin_user_google_subject', async () => {
    const id = newId();
    const suffix = newId();
    const INSERT = `INSERT INTO "AdminUser" ("id", "googleSubject", "email", "displayName", "isActive")
                    VALUES ($1, $2, $3, 'Aarti', true)`;
    try {
      await query(INSERT, [id, `sub-${suffix}`, `owner-${suffix}@example.test`]);
      await expectUniqueViolation('uq_admin_user_google_subject', INSERT, [
        newId(),
        `sub-${suffix}`,
        `other-${suffix}@example.test`,
      ]);
    } finally {
      await query(`DELETE FROM "AdminUser" WHERE "id" = $1`, [id]);
    }
  });
});

describe('AdminCredential credentialId is unique (AC 7 — canon #34)', () => {
  it('given a registered passkey, when a second row claims the same credentialId, then 23505 via uq_admin_credential_credential_id', async () => {
    const adminId = newId();
    const credentialRowId = newId();
    const suffix = newId();
    const INSERT_CREDENTIAL = `INSERT INTO "AdminCredential" ("id", "adminUserId", "credentialId", "publicKey", "signCount")
                               VALUES ($1, $2, $3, 'pk-fixture', 0)`;
    try {
      await query(
        `INSERT INTO "AdminUser" ("id", "googleSubject", "email", "displayName", "isActive")
         VALUES ($1, $2, $3, 'Aarti', true)`,
        [adminId, `sub-${suffix}`, `owner-${suffix}@example.test`],
      );
      await query(INSERT_CREDENTIAL, [credentialRowId, adminId, `cred-${suffix}`]);
      await expectUniqueViolation('uq_admin_credential_credential_id', INSERT_CREDENTIAL, [
        newId(),
        adminId,
        `cred-${suffix}`,
      ]);
    } finally {
      await query(`DELETE FROM "AdminCredential" WHERE "id" = $1`, [credentialRowId]);
      await query(`DELETE FROM "AdminUser" WHERE "id" = $1`, [adminId]);
    }
  });
});

describe('Setting (key, scope) is unique (canon #38 — one row per tunable per scope)', () => {
  it('given the seeded humanCodePrefix row, when a duplicate (key, scope) is inserted, then 23505 via uq_setting_key_scope', async () => {
    await expectUniqueViolation(
      'uq_setting_key_scope',
      `INSERT INTO "Setting" ("id", "key", "valueJson", "scope") VALUES ($1, 'humanCodePrefix', '"ZZ"'::jsonb, 'GLOBAL')`,
      [newId()],
    );
  });
});
