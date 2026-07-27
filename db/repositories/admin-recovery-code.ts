import { and, desc, eq, isNotNull, isNull } from 'drizzle-orm';

import type { db } from '../client';
import { adminRecoveryCode } from '../schema/admin';

/**
 * The `AdminRecoveryCode` statements phases 31b–31d need (phase 31a §2.1; canon §8.2 #43,
 * §13.4).
 *
 * THE PLAINTEXT CODE NEVER REACHES THIS FILE. Every function below takes a KDF hash string
 * (`scrypt$…`, minted by `core/authz/recovery-code.ts`) or a row id, and nothing here logs
 * anything. There is deliberately NO "find by code" and no index on `codeHash`: redemption
 * loads the admin's live rows and compares each in constant time, because a hash you can look
 * up is a hash you can probe.
 *
 * NO DEFAULT INSTANCE, for the same reason as `./admin-session.ts` — the console has its own
 * env parse and passes its own executor. The `import type` above is erased at build time.
 */

/** A pooled drizzle client, or a test's transaction. `import type` — no runtime import. */
export type Executor = Pick<typeof db, 'select' | 'insert' | 'update'>;

/**
 * `replaceAll` needs a real transaction, so it takes the drizzle client itself rather than the
 * narrowed `Executor`. `transaction` is the whole point of the method — ten new codes without
 * revoking the old ones, or ten revocations with nothing to replace them, are both worse than
 * doing nothing.
 */
export type TransactionalExecutor = Executor & Pick<typeof db, 'transaction'>;

/**
 * A recovery code row, as the domain sees it. `codeHash` is present because redemption has to
 * compare against it — it is a salted, peppered, slow-KDF hash and is useless without
 * `RECOVERY_CODE_PEPPER`, which is not in the database.
 */
export type AdminRecoveryCodeRecord = {
  readonly id: string;
  readonly adminUserId: string;
  readonly codeHash: string;
  readonly usedAt: Date | null;
  readonly revokedAt: Date | null;
  readonly createdAt: Date;
};

export type AdminRecoveryCodeStore = {
  /** The rows a redemption may match against: neither used nor revoked nor soft-deleted. */
  listLive(adminUserId: string): Promise<readonly AdminRecoveryCodeRecord[]>;
  /**
   * Single use. The `usedAt IS NULL` predicate is the guard, not a nicety: two concurrent
   * redemptions of the same code must not both succeed, and the second UPDATE matches no row.
   *
   * **Phase 31d made it report which caller won** (AC-1b). `true` means this call is the one that
   * burned the row; `false` means somebody else already had. Nothing about the SQL changed — the
   * conditional UPDATE was always the guard — but a caller that could not see the row count had
   * no way to refuse the loser, and "verify, then burn, then both proceed" is exactly the race
   * that criterion exists to catch.
   */
  markUsed(id: string, usedAt: Date): Promise<boolean>;
  /**
   * `max(usedAt)` for this admin, or `null` if no code has ever been redeemed. `SEC-218`'s
   * 24 h cool-down is a PROJECTION over this — there is no stored flag, and nothing clears it.
   */
  maxUsedAt(adminUserId: string): Promise<Date | null>;
  /**
   * Regeneration, ATOMICALLY: revoke every outstanding row and insert exactly ten new ones in
   * ONE transaction. Killed halfway, neither half lands — the alternative is an owner holding
   * ten codes that no longer work, or twenty that all do.
   */
  replaceAll(adminUserId: string, codeHashes: readonly string[], now: Date): Promise<void>;
};

/** Canon §13.4: ten per generation. Asserted here so a caller cannot quietly write nine. */
export const RECOVERY_CODES_PER_GENERATION = 10;

const COLUMNS = {
  id: adminRecoveryCode.id,
  adminUserId: adminRecoveryCode.adminUserId,
  codeHash: adminRecoveryCode.codeHash,
  usedAt: adminRecoveryCode.usedAt,
  revokedAt: adminRecoveryCode.revokedAt,
  createdAt: adminRecoveryCode.createdAt,
};

export function createAdminRecoveryCodeStore(
  database: TransactionalExecutor,
): AdminRecoveryCodeStore {
  return {
    async listLive(adminUserId: string): Promise<readonly AdminRecoveryCodeRecord[]> {
      return (
        database
          .select(COLUMNS)
          .from(adminRecoveryCode)
          .where(
            and(
              eq(adminRecoveryCode.adminUserId, adminUserId),
              isNull(adminRecoveryCode.usedAt),
              isNull(adminRecoveryCode.revokedAt),
              isNull(adminRecoveryCode.deletedAt), // DM-04
            ),
          )
          // `createdAt` THEN `id`. Ten rows written by one INSERT share the transaction's clock to
          // the microsecond, so `createdAt` alone leaves their order up to Postgres — and phase
          // 31c's acknowledgement asks for **the tenth code**, which has to mean the same row on
          // every read. `id` is UUID v7 and monotonic within a millisecond (DM-03), so the pair is
          // insertion order, always.
          .orderBy(adminRecoveryCode.createdAt, adminRecoveryCode.id)
      );
    },

    async markUsed(id: string, usedAt: Date): Promise<boolean> {
      // `RETURNING "id"` rather than a driver-specific `rowCount`: the row that comes back IS the
      // row this statement updated, and Postgres serialises the two concurrent UPDATEs on it —
      // the loser re-evaluates `usedAt IS NULL` after the winner commits, matches nothing, and
      // returns an empty array. That is the whole of AC-1b's single-use-under-a-race guarantee.
      const rows = await database
        .update(adminRecoveryCode)
        .set({ usedAt })
        .where(and(eq(adminRecoveryCode.id, id), isNull(adminRecoveryCode.usedAt)))
        .returning({ id: adminRecoveryCode.id });

      return rows.length === 1;
    },

    async maxUsedAt(adminUserId: string): Promise<Date | null> {
      // ORDER BY … DESC LIMIT 1 rather than max(): it uses
      // idx_admin_recovery_code_admin_user_id_used_at directly. `usedAt IS NOT NULL` is
      // REQUIRED, not decoration — Postgres sorts NULLs FIRST on DESC, so without it a
      // never-redeemed row would win the ordering and every cool-down would read as "none".
      const rows = await database
        .select({ usedAt: adminRecoveryCode.usedAt })
        .from(adminRecoveryCode)
        .where(
          and(
            eq(adminRecoveryCode.adminUserId, adminUserId),
            isNotNull(adminRecoveryCode.usedAt),
            isNull(adminRecoveryCode.deletedAt),
          ),
        )
        .orderBy(desc(adminRecoveryCode.usedAt))
        .limit(1);

      return rows[0]?.usedAt ?? null;
    },

    async replaceAll(adminUserId: string, codeHashes: readonly string[], now: Date): Promise<void> {
      if (codeHashes.length !== RECOVERY_CODES_PER_GENERATION) {
        throw new Error(
          `replaceAll expects exactly ${RECOVERY_CODES_PER_GENERATION} hashes, received ${codeHashes.length}`,
        );
      }

      await database.transaction(async (tx) => {
        // Revoke first. If the insert then fails, the transaction rolls the revocation back
        // too — the owner is never left with no working codes.
        await tx
          .update(adminRecoveryCode)
          .set({ revokedAt: now })
          .where(
            and(
              eq(adminRecoveryCode.adminUserId, adminUserId),
              isNull(adminRecoveryCode.revokedAt),
              isNull(adminRecoveryCode.deletedAt),
            ),
          );

        await tx
          .insert(adminRecoveryCode)
          .values(codeHashes.map((codeHash) => ({ adminUserId, codeHash })));
      });
    },
  };
}
