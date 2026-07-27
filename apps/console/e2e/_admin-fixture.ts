import { nodeScrypt } from '@repo/adapter-local/node-scrypt';
import { newId } from '@repo/core';
import { generateRecoveryCodes, hashNewRecoveryCode } from '@repo/core/authz';
import { db, dbUnpooled, pools } from '@repo/db';
import { createHash, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';

/**
 * The E2E fixture: one active `AdminUser` and one Google-only `Session`, written straight to
 * Postgres (phase 31c §6, AC 9).
 *
 * **WHY THE GOOGLE STEP IS SKIPPED, and why that is honest.** Signing in with Google needs real
 * OIDC credentials, which this build does not have and must not invent — phase 30e's own specs
 * cover the door end to end, including the allowlist and the generic 404. What 31c has to prove
 * is everything AFTER Google: the forced `/setup`, two passkey ceremonies in a real browser, the
 * codes, the acknowledgement, and the wall coming down. So the fixture mints exactly the row
 * `mintAdminSession` mints — `{google: true, passkey: false}`, 8 h absolute, one `__Host-` cookie
 * carrying a 32-byte token whose SHA-256 is what the table holds — and the browser takes it from
 * there.
 *
 * The token bytes and the digest are written out here rather than imported from
 * `apps/console/src/server/session.ts`, because that module carries `import 'server-only'`, which
 * throws under plain Node. They are four lines, and the spec asserts the cookie actually works.
 */

export const ADMIN_SESSION_COOKIE = '__Host-admin_session';

export type AdminFixture = {
  readonly adminUserId: string;
  readonly rawToken: string;
};

function createRawToken(): string {
  return randomBytes(32).toString('base64url');
}

function hashToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

/** An active owner with a live, Google-only admin session and NO passkey and NO codes. */
export async function createSignedInOwner(): Promise<AdminFixture> {
  const adminUserId = newId();
  const sessionId = newId();
  const rawToken = createRawToken();
  const now = new Date();
  const eightHours = 8 * 60 * 60 * 1000;

  await db.execute(sql`
    INSERT INTO "AdminUser" ("id", "googleSubject", "email", "displayName", "isActive")
    VALUES (${adminUserId}, ${`e2e-${adminUserId}`}, ${`${adminUserId}@example.test`},
            ${'Aarti (e2e)'}, ${true})
  `);

  await db.execute(sql`
    INSERT INTO "Session" ("id", "subjectType", "subjectId", "tokenHash", "mode", "factorsJson",
                           "ip", "userAgent", "expiresAt", "lastSeenAt")
    VALUES (${sessionId}, ${'ADMIN'}, ${adminUserId}, ${hashToken(rawToken)}, ${'OWNER_CONSOLE'},
            ${JSON.stringify({ google: true, passkey: false, stepUpAt: {} })}::jsonb,
            ${'127.0.0.1'}, ${'Playwright'},
            ${new Date(now.getTime() + eightHours).toISOString()}, ${now.toISOString()})
  `);

  return { adminUserId, rawToken };
}

/**
 * Phase 31d: the same owner, but **already set up and already locked out of her passkeys** — two
 * `AdminCredential` rows she can no longer reach (the phone is gone, the key is in a drawer in
 * another city), acknowledged recovery codes, and a Google-only session.
 *
 * The ten codes are hashed with the REAL scrypt adapter and the REAL pepper, exactly as
 * `admin.generateRecoveryCodes` would, and the plaintext is returned to the spec ONCE — which is
 * the same contract the owner gets. They are written here rather than through the action because
 * on a setup-complete account generation is (correctly) refused without a fresh step-up.
 */
export async function createOwnerLockedOutOfPasskeys(): Promise<
  AdminFixture & { readonly codes: readonly string[] }
> {
  const owner = await createSignedInOwner();

  for (let index = 0; index < 2; index += 1) {
    // **A REAL-SHAPED CREDENTIAL ID, and that is load-bearing.** `admin.beginPasskeyRegistration`
    // puts every live credential into `excludeCredentials`, and the browser base64url-DECODES
    // each id before handing it to the authenticator. A readable placeholder like
    // `e2e-cred-<uuid>` is not valid base64url, so `navigator.credentials.create()` rejects and
    // the post-recovery enrolment fails for a reason that has nothing to do with the product.
    await db.execute(sql`
      INSERT INTO "AdminCredential" ("id", "adminUserId", "credentialId", "publicKey", "signCount")
      VALUES (${newId()}, ${owner.adminUserId}, ${randomBytes(32).toString('base64url')},
              ${'e2e-public-key'}, ${0})
    `);
  }

  /*
   * The one `process.env` read in this build outside an `env.ts`, and it is deliberate.
   *
   * This fixture runs under PLAIN NODE, beside Playwright — it cannot import
   * `apps/console/src/env.ts`, which carries `import 'server-only'` and throws there (the same
   * reason the token helpers above are written out by hand rather than imported). The hashes it
   * writes must be peppered with exactly the value the server will verify against, so the value
   * has to come from the environment both processes share. It is a TEST fixture; nothing it does
   * ships.
   */
  // eslint-disable-next-line no-restricted-properties
  const pepper = process.env.RECOVERY_CODE_PEPPER ?? '';
  const codes = generateRecoveryCodes(nodeScrypt);
  for (const code of codes) {
    await db.execute(sql`
      INSERT INTO "AdminRecoveryCode" ("id", "adminUserId", "codeHash")
      VALUES (${newId()}, ${owner.adminUserId}, ${hashNewRecoveryCode(code, pepper, nodeScrypt)})
    `);
  }

  await db.execute(sql`
    UPDATE "AdminUser" SET "recoveryCodesAcknowledgedAt" = now() WHERE "id" = ${owner.adminUserId}
  `);

  return { ...owner, codes };
}

/** How many of this owner's recovery codes have been burned. AC-1's single-use, from Postgres. */
export async function countUsedRecoveryCodes(adminUserId: string): Promise<number> {
  const result = await db.execute(
    sql`SELECT count(*)::int AS "count" FROM "AdminRecoveryCode"
        WHERE "adminUserId" = ${adminUserId} AND "usedAt" IS NOT NULL`,
  );
  return (result.rows[0] as { count: number }).count;
}

/** The `RECOVERY_CODE_USED` queue, by channel. Canon §13.4 wants an email AND a phone call. */
export async function readRecoveryAlertChannels(adminUserId: string): Promise<string[]> {
  const result = await db.execute(
    sql`SELECT "channel" FROM "AlertEvent"
        WHERE "type" = 'RECOVERY_CODE_USED' AND "payloadJson"->>'adminUserId' = ${adminUserId}
        ORDER BY "channel"`,
  );
  return (result.rows as { channel: string }[]).map((row) => row.channel);
}

export async function countLivePasskeys(adminUserId: string): Promise<number> {
  const result = await db.execute(
    sql`SELECT count(*)::int AS "count" FROM "AdminCredential"
        WHERE "adminUserId" = ${adminUserId} AND "revokedAt" IS NULL`,
  );
  return (result.rows[0] as { count: number }).count;
}

export async function readRecoveryCodeHashes(adminUserId: string): Promise<string[]> {
  const result = await db.execute(
    sql`SELECT "codeHash" FROM "AdminRecoveryCode"
        WHERE "adminUserId" = ${adminUserId} AND "revokedAt" IS NULL
        ORDER BY "createdAt", "id"`,
  );
  return (result.rows as { codeHash: string }[]).map((row) => row.codeHash);
}

export async function recoveryCodesAcknowledged(adminUserId: string): Promise<boolean> {
  const result = await db.execute(
    sql`SELECT "recoveryCodesAcknowledgedAt" IS NOT NULL AS "acknowledged"
        FROM "AdminUser" WHERE "id" = ${adminUserId}`,
  );
  return (result.rows[0] as { acknowledged: boolean }).acknowledged;
}

/**
 * `bua_app` holds no `DELETE` grant (phase 4), so clean-up runs unpooled. `AuditLog` rows are
 * deliberately NOT removed and cannot be — migration 0003's trigger refuses `DELETE` for
 * everyone, which is canon §6 rule 8 being real.
 */
export async function deleteOwner(adminUserId: string): Promise<void> {
  for (const statement of [
    sql`DELETE FROM "AlertEvent" WHERE "payloadJson"->>'adminUserId' = ${adminUserId}`,
    sql`DELETE FROM "AdminRecoveryCode" WHERE "adminUserId" = ${adminUserId}`,
    sql`DELETE FROM "AdminCredential" WHERE "adminUserId" = ${adminUserId}`,
    sql`DELETE FROM "Session" WHERE "subjectId" = ${adminUserId}`,
    sql`DELETE FROM "AdminUser" WHERE "id" = ${adminUserId}`,
  ]) {
    await dbUnpooled.execute(statement);
  }
}

/**
 * **NO SPEC FILE MAY CLOSE THE POOLS, AND THIS IS THE BUG THAT TAUGHT US SO.**
 *
 * `workers: 1` puts every spec in ONE process, and Node's module cache makes `@repo/db`'s two
 * singleton pools shared by all of them — but Playwright loads each spec file only when it is
 * about to run it. A per-file `test.afterAll` that ended the pools therefore made the FIRST file
 * to finish close the connection the SECOND file had not opened yet, and that file died with
 * *"Cannot use a pool after calling end"* before its first fixture row was written. Reference
 * counting cannot save it either: the second file's `hold()` has not been evaluated when the
 * first file's `afterAll` runs.
 *
 * So the sockets are closed exactly once, by `e2e/_global-teardown.ts`, after the whole run.
 * It is idempotent because ending a pool twice throws in its own right.
 */
let closed = false;

export async function closePools(): Promise<void> {
  if (closed) return;
  closed = true;
  await pools.pool.end();
  await pools.poolUnpooled.end();
}
