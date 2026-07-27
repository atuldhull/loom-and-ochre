import { and, eq, isNull, sql } from 'drizzle-orm';

import type { db } from '../client';
import { adminUser } from '../schema/admin';
// The Postgres `admin_role` type, which IS `core/authz`'s `AdminRole` value for value (31a).
// Named from the schema rather than from `@repo/core/authz` so that no repository — a module the
// public bundle's graph check walks — names the admin authz package at all (`SEC-201`).
import type { AdminRole } from '../schema/enums';

/**
 * The two statements the admin door needs against `AdminUser` (phase 30e §2.2 step 8, §2.4).
 *
 * **THERE IS NO `insert` HERE, AND THERE NEVER WILL BE.** Phase 30e §3: no `AdminUser` row is
 * created on any path — not on ALLOW, not on DENY, not "helpfully" when the allowlist has the
 * `sub` but the row is missing. An admin is created by a human, by hand, with SQL. That rule is
 * enforced by the `Executor` type below, which grants `select` and `update` and nothing else:
 * an insert is not merely unwritten here, it does not typecheck.
 *
 * THERE IS NO DEFAULT INSTANCE, for the same reason as `./admin-session.ts`: `../client` binds
 * itself to `@repo/env`, and the console must not need the storefront's secrets to boot. The
 * caller passes an executor built from its own env parse. The `import type` above is erased.
 */

/** A pooled drizzle client, or a transaction. `import type` — no runtime import. */
export type Executor = Pick<typeof db, 'select' | 'update' | 'execute'>;

/**
 * Exactly what `evaluateAdminGate` needs and not one field more (canon §8: repositories return
 * domain objects, never ORM rows). No email, no display name, no role — the gate does not read
 * them, and a field that never leaves this file can never reach a log or a ledger.
 */
export type AdminUserRecord = { readonly id: string; readonly isActive: boolean };

/**
 * The three `AdminUser` facts `assertAdminAction` builds its `AdminPrincipal` from (phase 31b
 * §2.3). **They come from the DATABASE on every call** — never from the cookie, never from the
 * payload. `role` is carried and never branched on (§13.7: staff roles are dormant at launch).
 */
export type AdminPrincipalRecord = {
  readonly id: string;
  readonly role: AdminRole;
  readonly isActive: boolean;
  /** `AdminUser.recoveryCodesAcknowledgedAt !== null` — a boolean, because that is all it is. */
  readonly recoveryCodesAcknowledged: boolean;
  /** `AdminCredential` rows for this admin WHERE `revokedAt IS NULL` (`ADM-021`'s two passkeys). */
  readonly passkeyCount: number;
  /** `max(AdminRecoveryCode.usedAt)`, or `null` if none was ever redeemed (`SEC-218`). */
  readonly recoveryCodeLastUsedAt: Date | null;
};

/**
 * The two human-readable fields the WebAuthn ceremony needs (phase 31c §2.1). They are shown by
 * the authenticator in its account picker and are NOT part of any authorisation decision, which
 * is why they are read separately from the principal above rather than added to it — the gate
 * runs on every request and must not carry an email around.
 */
export type AdminProfileRecord = {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
};

export type AdminUserStore = {
  /** `null` when no live row carries that Google subject. The column is UNIQUE. */
  findByGoogleSubject(googleSubject: string): Promise<AdminUserRecord | null>;
  /** `null` when the row is gone or soft-deleted — which the gate reads as "no principal". */
  findPrincipalById(adminUserId: string): Promise<AdminPrincipalRecord | null>;
  /** What the authenticator shows her in its account picker (phase 31c). Never a secret. */
  findProfileById(adminUserId: string): Promise<AdminProfileRecord | null>;
  /** `SEC-ADM-06`: the owner can see when and from where she last signed in. */
  recordSignIn(input: { adminUserId: string; at: Date; ip: string }): Promise<void>;
  /**
   * `ADM-021` / AC-02.2: the instant she confirmed she has WRITTEN THE TEN CODES DOWN, proven
   * by typing the tenth one back. Setup — and the wall in front of the Console — ends here.
   * Written only by `admin.acknowledgeRecoveryCodes`, inside its transaction.
   */
  setRecoveryCodesAcknowledged(adminUserId: string, at: Date): Promise<void>;
};

export function createAdminUserStore(database: Executor): AdminUserStore {
  return {
    async findByGoogleSubject(googleSubject: string): Promise<AdminUserRecord | null> {
      const rows = await database
        .select({ id: adminUser.id, isActive: adminUser.isActive })
        .from(adminUser)
        .where(
          and(
            eq(adminUser.googleSubject, googleSubject),
            // DM-04: a soft-deleted row is not a row. A deactivated admin whose row was later
            // deleted must not come back as "no admin user" and then as anything else.
            isNull(adminUser.deletedAt),
          ),
        )
        .limit(1);

      return rows[0] ?? null;
    },

    async findPrincipalById(adminUserId: string): Promise<AdminPrincipalRecord | null> {
      // ONE ROUND TRIP, in plain SQL, deliberately. `assertAdminAction` runs this on EVERY admin
      // request; three separate statements meant three trips to Postgres for facts that are
      // always read together, and three connections held instead of one. Two scalar subqueries
      // are the boring way to say it, and `bua_app` needs nothing but SELECT for any of it.
      //
      // `usedAt IS NOT NULL` inside the max() is not decoration: without it a never-redeemed row
      // would still be counted and the cool-down would read wrong. `deletedAt IS NULL` is DM-04
      // on all three tables — a soft-deleted row is not a row.
      const result = await database.execute(sql`
        SELECT
          u."id"                                   AS "id",
          u."role"                                 AS "role",
          u."isActive"                             AS "isActive",
          (u."recoveryCodesAcknowledgedAt" IS NOT NULL) AS "recoveryCodesAcknowledged",
          (
            SELECT count(*)::int FROM "AdminCredential" c
            WHERE c."adminUserId" = u."id"
              AND c."revokedAt" IS NULL
              AND c."deletedAt" IS NULL
          )                                        AS "passkeyCount",
          (
            SELECT max(r."usedAt") FROM "AdminRecoveryCode" r
            WHERE r."adminUserId" = u."id"
              AND r."usedAt" IS NOT NULL
              AND r."deletedAt" IS NULL
          )                                        AS "recoveryCodeLastUsedAt"
        FROM "AdminUser" u
        WHERE u."id" = ${adminUserId} AND u."deletedAt" IS NULL
        LIMIT 1
      `);

      const row = result.rows[0] as
        | {
            id: string;
            role: AdminRole;
            isActive: boolean;
            recoveryCodesAcknowledged: boolean;
            passkeyCount: number;
            recoveryCodeLastUsedAt: Date | string | null;
          }
        | undefined;
      if (row === undefined) return null;

      return {
        id: row.id,
        role: row.role,
        isActive: row.isActive,
        recoveryCodesAcknowledged: row.recoveryCodesAcknowledged,
        passkeyCount: row.passkeyCount,
        recoveryCodeLastUsedAt:
          row.recoveryCodeLastUsedAt === null ? null : new Date(row.recoveryCodeLastUsedAt),
      };
    },

    async findProfileById(adminUserId: string): Promise<AdminProfileRecord | null> {
      const rows = await database
        .select({
          id: adminUser.id,
          email: adminUser.email,
          displayName: adminUser.displayName,
        })
        .from(adminUser)
        .where(and(eq(adminUser.id, adminUserId), isNull(adminUser.deletedAt))) // DM-04
        .limit(1);

      return rows[0] ?? null;
    },

    async recordSignIn(input: { adminUserId: string; at: Date; ip: string }): Promise<void> {
      await database
        .update(adminUser)
        .set({ lastSignInAt: input.at, lastSignInIp: input.ip })
        .where(eq(adminUser.id, input.adminUserId));
    },

    async setRecoveryCodesAcknowledged(adminUserId: string, at: Date): Promise<void> {
      await database
        .update(adminUser)
        .set({ recoveryCodesAcknowledgedAt: at })
        .where(and(eq(adminUser.id, adminUserId), isNull(adminUser.deletedAt))); // DM-04
    },
  };
}
