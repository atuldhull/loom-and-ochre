import { newId } from '@repo/core';
import { sql } from 'drizzle-orm';

import { consoleDatabase } from '../../../apps/console/src/server/database';
import {
  ADMIN_SESSION_COOKIE,
  hashAdminSessionToken,
} from '../../../apps/console/src/server/session';

/**
 * The fixtures the phase-30d specs share (phase 30d §6).
 *
 * They talk to the REAL Postgres from docker-compose.dev.yml, through the CONSOLE's own pool —
 * the same module instance the code under test uses, so a row written here is a row that module
 * can see. `@repo/env` never enters: the console must not need the storefront's secrets to boot,
 * and neither must its tests.
 *
 * `bua_app` deliberately holds no `DELETE` grant (phase 4), so clean-up runs on the unpooled
 * superuser connection.
 */

/** A real `AdminUser` row, because that is what `Session.subjectId` points at in production. */
export async function insertAdminUser(options?: {
  isActive?: boolean;
  recoveryCodesAcknowledged?: boolean;
}): Promise<string> {
  const adminUserId = newId();
  const isActive = options?.isActive ?? false;
  const acknowledgedAt =
    (options?.recoveryCodesAcknowledged ?? false) ? new Date().toISOString() : null;
  await consoleDatabase.db.execute(sql`
    INSERT INTO "AdminUser" ("id", "googleSubject", "email", "displayName", "isActive",
                             "recoveryCodesAcknowledgedAt")
    VALUES (${adminUserId}, ${`test-${adminUserId}`}, ${`${adminUserId}@example.test`},
            ${'Phase 30d fixture'}, ${isActive}, ${acknowledgedAt})
  `);
  return adminUserId;
}

/**
 * Phase 31b: a `Session` row with the EXACT `factorsJson`, clocks and device pair a spec wants,
 * written straight to Postgres so the gate reads a row nobody helped it build. The raw token is
 * returned once; only its SHA-256 reaches the table.
 */
export async function insertAdminSession(input: {
  adminUserId: string;
  factorsJson: unknown;
  ip?: string;
  userAgent?: string;
  expiresAt?: Date;
  lastSeenAt?: Date;
  revokedAt?: Date | null;
}): Promise<{ sessionId: string; rawToken: string }> {
  const sessionId = newId();
  const rawToken = `fixture-${newId()}`;
  const now = new Date();
  const eightHours = 8 * 60 * 60 * 1000;
  await consoleDatabase.db.execute(sql`
    INSERT INTO "Session" ("id", "subjectType", "subjectId", "tokenHash", "mode", "factorsJson",
                           "ip", "userAgent", "expiresAt", "lastSeenAt", "revokedAt")
    VALUES (${sessionId}, ${'ADMIN'}, ${input.adminUserId},
            ${await hashAdminSessionToken(rawToken)}, ${'OWNER_CONSOLE'},
            ${JSON.stringify(input.factorsJson)}::jsonb,
            ${input.ip ?? '203.0.113.10'}, ${input.userAgent ?? 'Fixture/1.0'},
            ${(input.expiresAt ?? new Date(now.getTime() + eightHours)).toISOString()},
            ${(input.lastSeenAt ?? now).toISOString()},
            ${input.revokedAt === undefined || input.revokedAt === null ? null : input.revokedAt.toISOString()})
  `);
  return { sessionId, rawToken };
}

/** `AdminCredential` rows are what `AdminPrincipal.passkeyCount` counts. Two ⇒ setup complete. */
export async function insertAdminCredentials(adminUserId: string, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await consoleDatabase.db.execute(sql`
      INSERT INTO "AdminCredential" ("id", "adminUserId", "credentialId", "publicKey", "signCount")
      VALUES (${newId()}, ${adminUserId}, ${`cred-${newId()}`}, ${'fixture-public-key'}, ${0})
    `);
  }
}

/** A redeemed recovery code — the only input to `SEC-218`'s 24 h cool-down projection. */
export async function insertUsedRecoveryCode(adminUserId: string, usedAt: Date): Promise<void> {
  await consoleDatabase.db.execute(sql`
    INSERT INTO "AdminRecoveryCode" ("id", "adminUserId", "codeHash", "usedAt")
    VALUES (${newId()}, ${adminUserId}, ${'scrypt$fixture'}, ${usedAt.toISOString()})
  `);
}

export type AuditRow = {
  id: string;
  actorId: string | null;
  action: string;
  afterJson: { action?: string; code?: string } | null;
  entityType: string;
  entityId: string;
  at: string;
};

export async function readAuditRows(adminUserId: string): Promise<AuditRow[]> {
  const result = await consoleDatabase.db.execute(
    sql`SELECT * FROM "AuditLog" WHERE "actorId" = ${adminUserId} ORDER BY "at"`,
  );
  return result.rows as unknown as AuditRow[];
}

export type AlertRow = {
  id: string;
  type: string;
  channel: string;
  sentAt: string | null;
  payloadJson: { adminUserId?: string; sessionId?: string; reason?: string };
};

export async function readAlertRows(adminUserId: string): Promise<AlertRow[]> {
  const result = await consoleDatabase.db.execute(
    sql`SELECT * FROM "AlertEvent" WHERE "payloadJson"->>'adminUserId' = ${adminUserId}`,
  );
  return result.rows as unknown as AlertRow[];
}

/**
 * Removes every row this spec wrote, children first.
 *
 * **`AuditLog` ROWS ARE DELIBERATELY NOT CLEANED UP, AND CANNOT BE.** Migration 0003's
 * `audit_log_immutable()` trigger refuses `DELETE` on that table **for the owner as well as for
 * `bua_app`** — canon §6 rule 8, "no DELETE grant, for anyone, ever" — and a fixture that could
 * delete a ledger row would mean the guarantee was not real. The rows this suite writes are
 * scoped to a fresh `AdminUser` id per test, so they isolate without being removed. `actorId`
 * carries no FK, so the `AdminUser` row still deletes cleanly underneath them.
 */
export async function deleteAdminFixtures(adminUserId: string): Promise<void> {
  await consoleDatabase.dbUnpooled.execute(
    sql`DELETE FROM "AlertEvent" WHERE "payloadJson"->>'adminUserId' = ${adminUserId}`,
  );
  await consoleDatabase.dbUnpooled.execute(
    sql`DELETE FROM "AdminRecoveryCode" WHERE "adminUserId" = ${adminUserId}`,
  );
  await consoleDatabase.dbUnpooled.execute(
    sql`DELETE FROM "AdminCredential" WHERE "adminUserId" = ${adminUserId}`,
  );
  await consoleDatabase.dbUnpooled.execute(
    sql`DELETE FROM "Session" WHERE "subjectId" = ${adminUserId}`,
  );
  await consoleDatabase.dbUnpooled.execute(
    sql`DELETE FROM "AdminUser" WHERE "id" = ${adminUserId}`,
  );
}

export type SessionRow = {
  id: string;
  subjectType: string;
  subjectId: string;
  tokenHash: string;
  mode: string;
  factorsJson: { google: boolean; passkey: boolean; stepUpAt: Record<string, string> | null };
  ip: string;
  userAgent: string;
  expiresAt: string;
  lastSeenAt: string;
  revokedAt: string | null;
  city: string | null;
};

export async function readSessionRows(adminUserId: string): Promise<SessionRow[]> {
  const result = await consoleDatabase.db.execute(
    sql`SELECT * FROM "Session" WHERE "subjectId" = ${adminUserId}`,
  );
  return result.rows as unknown as SessionRow[];
}

/** `SELECT … WHERE "tokenHash" = <the RAW token>` — phase 30d AC 4 wants this to be empty. */
export async function countSessionsWithTokenHash(value: string): Promise<number> {
  const result = await consoleDatabase.db.execute(
    sql`SELECT count(*)::int AS "count" FROM "Session" WHERE "tokenHash" = ${value}`,
  );
  return (result.rows[0] as { count: number }).count;
}

/** Moves one of the clocks directly in Postgres — exactly what §7's psql walkthrough does. */
export async function setSessionColumn(
  adminUserId: string,
  column: 'expiresAt' | 'lastSeenAt' | 'revokedAt',
  value: Date,
): Promise<void> {
  await consoleDatabase.dbUnpooled.execute(
    sql`UPDATE "Session" SET ${sql.identifier(column)} = ${value.toISOString()}
        WHERE "subjectId" = ${adminUserId}`,
  );
}

export function cookieHeader(rawToken: string): string {
  return `${ADMIN_SESSION_COOKIE}=${rawToken}`;
}

/** Status, the FULL header map (sorted, so it is comparable byte for byte) and the body. */
export async function snapshotResponse(response: Response): Promise<{
  status: number;
  headers: Record<string, string>;
  body: string;
}> {
  const headers = Object.fromEntries(
    [...response.headers.entries()].sort(([a], [b]) => a.localeCompare(b)),
  );
  return { status: response.status, headers, body: await response.text() };
}

export async function closeConsolePools(): Promise<void> {
  await consoleDatabase.pools.pool.end();
  await consoleDatabase.pools.poolUnpooled.end();
}
