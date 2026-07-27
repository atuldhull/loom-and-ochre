import { nodeScrypt } from '@repo/adapter-local/node-scrypt';
import { newId } from '@repo/core';
import { generateRecoveryCodes, hashNewRecoveryCode } from '@repo/core/authz';
import { dbUnpooled, pools } from '@repo/db';
import {
  createAdminRecoveryCodeStore,
  RECOVERY_CODES_PER_GENERATION,
} from '@repo/db/repositories/admin-recovery-code';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * Phase 31a §6 / AC 9 — `replaceAll` against a REAL Postgres.
 *
 * ATOMICITY IS THE POINT and a mock cannot prove it (canon §8, Tests): ten new codes without
 * revoking the old ones, or ten revocations with nothing to replace them, are both strictly
 * worse than doing nothing, and only a real transaction rules both out. The specs therefore
 * COMMIT — a rolled-back outer transaction would swallow the inner one and prove nothing — and
 * clean up after themselves on the unpooled superuser connection, because `bua_app` deliberately
 * holds no DELETE grant (phase 4).
 *
 * `generateRecoveryCodes` is imported from the SUBPATH `@repo/core/authz` below, not the barrel:
 * admin code is deliberately absent from `@repo/core` (SEC-201).
 */

const PEPPER = 'phase-31a-db-test-pepper-not-a-real-secret-01234567';

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

async function insertAdminUser(): Promise<string> {
  const adminUserId = newId();
  await dbUnpooled.execute(sql`
    INSERT INTO "AdminUser" ("id", "googleSubject", "email", "displayName", "isActive")
    VALUES (${adminUserId}, ${`31a-${adminUserId}`}, ${`${adminUserId}@example.test`},
            ${'Phase 31a fixture'}, true)
  `);
  return adminUserId;
}

async function cleanUp(adminUserId: string): Promise<void> {
  await dbUnpooled.execute(
    sql`DELETE FROM "AdminRecoveryCode" WHERE "adminUserId" = ${adminUserId}`,
  );
  await dbUnpooled.execute(sql`DELETE FROM "AdminUser" WHERE "id" = ${adminUserId}`);
}

/** The driver hands timestamps back as strings on this connection, so they stay strings here. */
type RawRow = { id: string; codeHash: string; usedAt: string | null; revokedAt: string | null };

async function readAllRows(adminUserId: string): Promise<RawRow[]> {
  const result = await dbUnpooled.execute(
    sql`SELECT "id", "codeHash", "usedAt", "revokedAt" FROM "AdminRecoveryCode"
        WHERE "adminUserId" = ${adminUserId} ORDER BY "createdAt"`,
  );
  return result.rows as unknown as RawRow[];
}

function tenHashes(): string[] {
  return generateRecoveryCodes(nodeScrypt).map((code) =>
    hashNewRecoveryCode(code, PEPPER, nodeScrypt),
  );
}

describe('AdminRecoveryCode.replaceAll (AC 9)', () => {
  it('given ten outstanding codes, when replaceAll runs, then all ten are revoked and exactly ten unused rows remain', async () => {
    const adminUserId = await insertAdminUser();
    const store = createAdminRecoveryCodeStore(dbUnpooled);
    try {
      const first = tenHashes();
      await store.replaceAll(adminUserId, first, new Date());

      const live = await store.listLive(adminUserId);
      expect(live).toHaveLength(RECOVERY_CODES_PER_GENERATION);
      expect(live.map((row) => row.codeHash).sort()).toEqual([...first].sort());

      const regeneratedAt = new Date();
      const second = tenHashes();
      await store.replaceAll(adminUserId, second, regeneratedAt);

      const rows = await readAllRows(adminUserId);
      expect(rows).toHaveLength(2 * RECOVERY_CODES_PER_GENERATION);

      // Every row of the FIRST generation is revoked…
      const oldRows = rows.filter((row) => first.includes(row.codeHash));
      expect(oldRows).toHaveLength(RECOVERY_CODES_PER_GENERATION);
      for (const row of oldRows) {
        expect(row.revokedAt).not.toBeNull();
      }

      // …and exactly ten unused, unrevoked rows remain, all from the second generation.
      const stillLive = await store.listLive(adminUserId);
      expect(stillLive).toHaveLength(RECOVERY_CODES_PER_GENERATION);
      expect(stillLive.map((row) => row.codeHash).sort()).toEqual([...second].sort());
    } finally {
      await cleanUp(adminUserId);
    }
  });

  it('given a generation that is not exactly ten hashes, when replaceAll runs, then it refuses and writes NOTHING', async () => {
    const adminUserId = await insertAdminUser();
    const store = createAdminRecoveryCodeStore(dbUnpooled);
    try {
      const first = tenHashes();
      await store.replaceAll(adminUserId, first, new Date());

      await expect(store.replaceAll(adminUserId, first.slice(0, 9), new Date())).rejects.toThrow(
        /exactly 10 hashes/,
      );

      // Neither half landed: the outstanding generation is untouched.
      const live = await store.listLive(adminUserId);
      expect(live).toHaveLength(RECOVERY_CODES_PER_GENERATION);
      expect(live.map((row) => row.codeHash).sort()).toEqual([...first].sort());
    } finally {
      await cleanUp(adminUserId);
    }
  });

  it('given an INSERT that fails after the UPDATE half has run, when replaceAll runs, then the revocation rolls back too — neither half lands', async () => {
    const adminUserId = await insertAdminUser();
    const store = createAdminRecoveryCodeStore(dbUnpooled);
    try {
      const first = tenHashes();
      await store.replaceAll(adminUserId, first, new Date());

      // The injected failure: Postgres refuses a NUL byte inside a `text` value (22021). The
      // tenth hash therefore kills the INSERT half of the transaction AFTER the UPDATE half has
      // already revoked all ten outstanding rows. That is precisely the "kill it mid-way" case,
      // expressed as something the database itself refuses rather than as a mock.
      const poisoned = [...tenHashes().slice(0, 9), 'scrypt$N=16384,r=8,p=1$aabb$dead\u0000beef'];
      await expect(store.replaceAll(adminUserId, poisoned, new Date())).rejects.toThrow();

      // The original generation is still live and still UNREVOKED — the revocation rolled back.
      const live = await store.listLive(adminUserId);
      expect(live).toHaveLength(RECOVERY_CODES_PER_GENERATION);
      expect(live.map((row) => row.codeHash).sort()).toEqual([...first].sort());

      const rows = await readAllRows(adminUserId);
      expect(rows).toHaveLength(RECOVERY_CODES_PER_GENERATION);
      for (const row of rows) {
        expect(row.revokedAt).toBeNull();
      }
    } finally {
      await cleanUp(adminUserId);
    }
  });
});

describe('AdminRecoveryCode single use and the cool-down projection (SEC-218)', () => {
  it('given no code has ever been redeemed, when maxUsedAt is read, then it is null — there is no flag, only a projection', async () => {
    const adminUserId = await insertAdminUser();
    const store = createAdminRecoveryCodeStore(dbUnpooled);
    try {
      await store.replaceAll(adminUserId, tenHashes(), new Date());
      expect(await store.maxUsedAt(adminUserId)).toBeNull();
    } finally {
      await cleanUp(adminUserId);
    }
  });

  it('given two redemptions, when maxUsedAt is read, then it is the LATER one', async () => {
    const adminUserId = await insertAdminUser();
    const store = createAdminRecoveryCodeStore(dbUnpooled);
    try {
      await store.replaceAll(adminUserId, tenHashes(), new Date());
      const live = await store.listLive(adminUserId);
      const [firstCode, secondCode] = live;

      const earlier = new Date('2026-07-20T09:00:00.000Z');
      const later = new Date('2026-07-21T09:00:00.000Z');
      await store.markUsed(firstCode?.id ?? '', earlier);
      await store.markUsed(secondCode?.id ?? '', later);

      expect((await store.maxUsedAt(adminUserId))?.toISOString()).toBe(later.toISOString());
    } finally {
      await cleanUp(adminUserId);
    }
  });

  it('given a code that has already been redeemed, when markUsed runs again, then the original instant survives — single use', async () => {
    const adminUserId = await insertAdminUser();
    const store = createAdminRecoveryCodeStore(dbUnpooled);
    try {
      await store.replaceAll(adminUserId, tenHashes(), new Date());
      const [target] = await store.listLive(adminUserId);
      const id = target?.id ?? '';

      const original = new Date('2026-07-20T09:00:00.000Z');
      await store.markUsed(id, original);
      await store.markUsed(id, new Date('2026-07-21T09:00:00.000Z'));

      const rows = await readAllRows(adminUserId);
      const row = rows.find((candidate) => candidate.id === id);
      expect(new Date(row?.usedAt ?? 0).toISOString()).toBe(original.toISOString());

      // …and it is no longer a candidate for redemption.
      const live = await store.listLive(adminUserId);
      expect(live.map((candidate) => candidate.id)).not.toContain(id);
      expect(live).toHaveLength(RECOVERY_CODES_PER_GENERATION - 1);
    } finally {
      await cleanUp(adminUserId);
    }
  });
});
