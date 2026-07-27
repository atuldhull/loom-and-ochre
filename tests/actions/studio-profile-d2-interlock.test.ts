import { nodeCryptoHash } from '@repo/adapter-local/node-crypto';
import {
  createFormTokenService,
  createRateLimiter,
  type CounterStore,
  type EmailMessage,
  type EmailPort,
  type EmailSendResult,
} from '@repo/core';
import { dbUnpooled } from '@repo/db';
import type { Tx } from '@repo/db/human-codes';
import { settingsRepository } from '@repo/db/repositories/settings';
import { auditLog } from '@repo/db/schema';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { updateStudioProfile } from '../../apps/console/src/actions/studio-profile';
import { env } from '../../apps/console/src/env';
import { consoleDatabase } from '../../apps/console/src/server/database';
import { createMutation, type AuditRow } from '../../apps/storefront/src/actions/_mutation';
import { CONTACT_FORM_ID, createEnquiryAction } from '../../apps/storefront/src/actions/enquiry-create';
import {
  closeConsolePools,
  cookieHeader,
  deleteAdminFixtures,
  insertAdminCredentials,
  insertAdminSession,
  insertAdminUser,
} from '../console/helpers/admin-session-fixtures';

/**
 * Phase 34f §3 — THE D2 INTERLOCK. Proving the Studio Profile screen actually CONTROLS where
 * enquiries land: change `studioEmail` through `studioProfile.update`, then submit the public
 * contact form and watch the `EnquiryNotification` follow the NEW address — because the enquiry
 * action reads the same `Setting.studioEmail` this screen writes (RELEASE-PLAN D2).
 *
 * The `studioEmail` row is COMMITTED by the action (so the pooled `getContactSettings` sees it) and
 * restored afterwards; the enquiry's own writes run inside a rolled-back transaction, so no
 * `EnquiryMessage` is left behind.
 */

const RENDER_AT = new Date('2026-07-25T09:00:00.000Z');
const SUBMIT_AT = new Date(RENDER_AT.getTime() + 2000);
const CLIENT_IP = '203.0.113.77';
const PEPPER = 'test-pepper-that-is-long-enough-abc';
const formTokens = createFormTokenService(nodeCryptoHash, PEPPER);
const USER_AGENT = 'D2InterlockTest/1.0';

let adminUserId: string;
let clientIp: string;
let emailSnapshot: { valueJson: unknown; version: number; updatedBy: string | null };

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

function memoryCounter(name: string): CounterStore {
  const counts = new Map<string, number>();
  return {
    name,
    increment(bucketKey: string, windowStartMs: number): Promise<number> {
      const key = `${bucketKey}:${String(windowStartMs)}`;
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      return Promise.resolve(next);
    },
  };
}

function fakeEmailPort(): EmailPort & { readonly sent: EmailMessage[] } {
  const sent: EmailMessage[] = [];
  return {
    name: 'fake',
    sent,
    send(message: EmailMessage): Promise<EmailSendResult> {
      sent.push(message);
      return Promise.resolve({ ok: true, providerMessageId: 'fake-1' });
    },
  };
}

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

beforeEach(async () => {
  adminUserId = await insertAdminUser({ isActive: true });
  clientIp = `203.0.113.${Math.floor(Math.random() * 200) + 1}-${adminUserId.slice(0, 8)}`;
  const result = await consoleDatabase.dbUnpooled.execute(
    sql`SELECT "valueJson", "version", "updatedBy" FROM "Setting" WHERE "scope" = 'GLOBAL' AND "key" = 'studioEmail'`,
  );
  const row = (result.rows as { valueJson: unknown; version: number | string; updatedBy: string | null }[])[0];
  emailSnapshot = {
    valueJson: row?.valueJson ?? null,
    version: row === undefined ? 1 : typeof row.version === 'string' ? Number.parseInt(row.version, 10) : row.version,
    updatedBy: row?.updatedBy ?? null,
  };
});

afterEach(async () => {
  await consoleDatabase.dbUnpooled.execute(sql`
    UPDATE "Setting"
    SET "valueJson" = ${JSON.stringify(emailSnapshot.valueJson ?? null)}::jsonb,
        "version" = ${emailSnapshot.version},
        "updatedBy" = ${emailSnapshot.updatedBy}
    WHERE "scope" = 'GLOBAL' AND "key" = 'studioEmail'
  `);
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
    factorsJson: { google: true, passkey: true, stepUpAt: { SETTINGS: new Date().toISOString() } },
    ip: clientIp,
    userAgent: USER_AGENT,
  });
  return rawToken;
}

describe('D2 interlock — the screen controls where enquiries land', () => {
  it('after studioProfile.update sets studioEmail, the EnquiryNotification is sent TO that address', async () => {
    const newAddress = `interlock-${adminUserId.slice(0, 8)}@studio.example`;

    // 1. The owner changes her studio email through the ONE write path (committed).
    const rawToken = await session();
    const before = (await settingsRepository.readStudioProfile()).version;
    const result = await updateStudioProfile(
      {
        studioEmail: newAddress,
        reason: 'Pointing enquiries at my new address.',
        expectedVersion: before,
        idempotencyKey: `d2-${adminUserId}`,
      },
      { origin: env.ADMIN_ORIGIN, cookieHeader: cookieHeader(rawToken), ip: clientIp, userAgent: USER_AGENT },
    );
    expect(result.ok).toBe(true);

    // 2. The reader the storefront uses reflects it.
    const settings = await settingsRepository.getContactSettings();
    expect(settings.studioEmail).toBe(newAddress);

    // 3. A real contact-form submission — the notification follows studioEmail, read LIVE from the
    //    same rows the screen just wrote (never a hard-coded or captured address).
    const emailPort = fakeEmailPort();
    await inRollbackTx(async (tx) => {
      const action = createEnquiryAction({
        mutation: createMutation({
          database: tx,
          readContext: () => Promise.resolve({ ip: CLIENT_IP, userAgent: 'test-agent/1.0' }),
          now: () => SUBMIT_AT,
          writeAudit,
        }),
        rateLimiter: createRateLimiter({
          hash: nodeCryptoHash,
          primary: memoryCounter('upstash'),
          fallback: memoryCounter('postgres'),
          reportBreach: () => undefined,
          reportDegraded: () => undefined,
          reportSharedBucket: () => undefined,
        }),
        formTokens,
        emailPort,
        readContext: () => Promise.resolve({ ip: CLIENT_IP, userAgent: 'test-agent/1.0' }),
        // THE REAL READER — the storefront's own, hitting the rows the screen just wrote.
        readContactSettings: () => settingsRepository.getContactSettings(),
        now: () => SUBMIT_AT,
        reportAckFailure: () => undefined,
        reportNotificationFailure: () => undefined,
      });

      const token = formTokens.issueFormToken(CONTACT_FORM_ID, RENDER_AT).token;
      const outcome = await action({
        fields: {
          email: 'meera@example.com',
          name: 'Meera',
          topic: 'Something else',
          message: 'Is the indigo closer to ink or to slate in daylight?',
        },
        formToken: token,
      });
      expect(outcome.status).toBe('SENT');
    });

    // The studio notification (everything not addressed to the sender) went to the NEW address.
    const notifications = emailPort.sent.filter((message) => message.to !== 'meera@example.com');
    expect(notifications).toHaveLength(1);
    expect(notifications[0]?.to).toBe(newAddress);
    expect(notifications[0]?.replyTo).toBe('meera@example.com');
  });
});
