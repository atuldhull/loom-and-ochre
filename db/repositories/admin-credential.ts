import { and, count, eq, isNull } from 'drizzle-orm';

import type { db } from '../client';
import { adminCredential } from '../schema/admin';

/**
 * The `AdminCredential` statements phases 31b–31d need (phase 31a §2.1; canon §8.2 #34).
 *
 * SQL lives here; the WebAuthn ceremony lives behind `core/authz/webauthn-port.ts` and its 31c
 * adapter. Nothing in this file verifies anything — it stores and it reads.
 *
 * NO DEFAULT INSTANCE, for the same reason as `./admin-session.ts`: `../client` binds itself to
 * `@repo/env`, and the console is a second deployable with its own env parse. The caller passes
 * an executor built from its own. The `import type` above is erased at build time.
 */

/** A pooled drizzle client, or a test's transaction. `import type` — no runtime import. */
export type Executor = Pick<typeof db, 'select' | 'insert' | 'update'>;

/**
 * A passkey, as the domain sees it — NOT the ORM row (canon §8). `publicKey` is here because
 * 31c's assertion verification needs it; there is nothing secret in a public key, and the
 * private half never left the authenticator.
 */
export type AdminCredentialRecord = {
  readonly id: string;
  readonly adminUserId: string;
  readonly credentialId: string;
  readonly publicKey: string;
  readonly signCount: number;
  readonly transports: readonly string[] | null;
  readonly aaguid: string | null;
  readonly deviceLabel: string | null;
  readonly createdAt: Date;
  readonly lastUsedAt: Date | null;
  readonly revokedAt: Date | null;
};

export type AdminCredentialInsert = {
  readonly adminUserId: string;
  readonly credentialId: string;
  readonly publicKey: string;
  readonly signCount: number;
  readonly transports?: readonly string[];
  readonly aaguid?: string | null;
  readonly deviceLabel?: string | null;
};

export type AdminCredentialStore = {
  /**
   * Every credential for this admin, revoked ones INCLUDED — the credential screen has to show
   * "revoked on Tuesday", not silently forget it existed.
   */
  listForAdmin(adminUserId: string): Promise<readonly AdminCredentialRecord[]>;
  /** `AdminPrincipal.passkeyCount` — non-revoked rows only (ADM-021's "two passkeys"). */
  passkeyCount(adminUserId: string): Promise<number>;
  insert(row: AdminCredentialInsert): Promise<void>;
  /**
   * By the WebAuthn credential id the browser asserted with. 31c needs the STORED `signCount`
   * from this to detect a cloned authenticator. Returns revoked rows too, deliberately: the
   * caller must be able to tell "that passkey was revoked" from "we have never seen it", and
   * silently returning `null` for a revoked one would hide a real security event.
   */
  findByCredentialId(credentialId: string): Promise<AdminCredentialRecord | null>;
  /** After a successful assertion: the authenticator's new counter and the moment it was used. */
  recordUse(id: string, signCount: number, usedAt: Date): Promise<void>;
  revoke(id: string, revokedAt: Date): Promise<void>;
};

const COLUMNS = {
  id: adminCredential.id,
  adminUserId: adminCredential.adminUserId,
  credentialId: adminCredential.credentialId,
  publicKey: adminCredential.publicKey,
  signCount: adminCredential.signCount,
  transports: adminCredential.transports,
  aaguid: adminCredential.aaguid,
  deviceLabel: adminCredential.deviceLabel,
  createdAt: adminCredential.createdAt,
  lastUsedAt: adminCredential.lastUsedAt,
  revokedAt: adminCredential.revokedAt,
};

export function createAdminCredentialStore(database: Executor): AdminCredentialStore {
  return {
    async listForAdmin(adminUserId: string): Promise<readonly AdminCredentialRecord[]> {
      return database
        .select(COLUMNS)
        .from(adminCredential)
        .where(
          and(
            eq(adminCredential.adminUserId, adminUserId),
            isNull(adminCredential.deletedAt), // DM-04
          ),
        )
        .orderBy(adminCredential.createdAt);
    },

    async passkeyCount(adminUserId: string): Promise<number> {
      const rows = await database
        .select({ total: count() })
        .from(adminCredential)
        .where(
          and(
            eq(adminCredential.adminUserId, adminUserId),
            isNull(adminCredential.revokedAt),
            isNull(adminCredential.deletedAt),
          ),
        );

      return rows[0]?.total ?? 0;
    },

    async insert(row: AdminCredentialInsert): Promise<void> {
      // `id` is omitted deliberately — the schema mints a UUID v7 through `$defaultFn(newId)`
      // (DM-03), so there is exactly one place ids come from.
      await database.insert(adminCredential).values({
        adminUserId: row.adminUserId,
        credentialId: row.credentialId,
        publicKey: row.publicKey,
        signCount: row.signCount,
        transports: row.transports === undefined ? null : [...row.transports],
        aaguid: row.aaguid ?? null,
        deviceLabel: row.deviceLabel ?? null,
      });
    },

    async findByCredentialId(credentialId: string): Promise<AdminCredentialRecord | null> {
      const rows = await database
        .select(COLUMNS)
        .from(adminCredential)
        .where(
          and(eq(adminCredential.credentialId, credentialId), isNull(adminCredential.deletedAt)),
        )
        .limit(1);

      return rows[0] ?? null;
    },

    async recordUse(id: string, signCount: number, usedAt: Date): Promise<void> {
      await database
        .update(adminCredential)
        .set({ signCount, lastUsedAt: usedAt })
        .where(eq(adminCredential.id, id));
    },

    async revoke(id: string, revokedAt: Date): Promise<void> {
      // Revocation, never deletion: canon §7.8 — nothing is ever hard-deleted, and a passkey
      // that vanished from the list is a passkey nobody can investigate.
      await database.update(adminCredential).set({ revokedAt }).where(eq(adminCredential.id, id));
    },
  };
}
