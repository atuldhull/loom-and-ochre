import {
  bigint,
  boolean,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { universalColumns } from './_columns';
import { adminRole } from './enums';

/**
 * The three admin-access tables (canon §8.2 #33, #34, #43). TABLES ONLY — phase 5a ships no
 * auth, no Better Auth wiring, no WebAuthn, no allowlist check, no KDF (phases 16 and 30–31
 * own all of it). Every value here is written by a later phase's server code; nothing writes
 * in 5a.
 *
 * `deletedBy → AdminUser.id` FKs across the whole database are declared in raw SQL in
 * migration 0011 (declaring them in _columns.ts would make _columns.ts import THIS file — a
 * circular import).
 */

/**
 * AdminUser (canon #33) — D5: two independent gates. The `googleSubject` row alone grants
 * NOTHING; the sub must ALSO appear in the server-side ADMIN_GOOGLE_SUBJECT_ALLOWLIST env
 * allowlist. Removing either revokes access. Staff roles exist but are dormant at launch.
 */
export const adminUser = pgTable(
  'AdminUser',
  {
    ...universalColumns,
    googleSubject: text('googleSubject').notNull(), // plain text — never citext (phase 5a §2.3)
    email: text('email').notNull(),
    displayName: text('displayName').notNull(),
    role: adminRole('role').notNull().default('OWNER'), // staff roles dormant at launch (§13.7)
    isActive: boolean('isActive').notNull(), // gate 2 of D5 — no default: creating an admin is a deliberate act
    lastSignInAt: timestamp('lastSignInAt', { withTimezone: true }),
    lastSignInIp: text('lastSignInIp'),
    // Phase 31a §2.1 (ADM-021 / PAGE-ADM-02): the instant Aarti confirmed she has WRITTEN THE
    // TEN CODES DOWN. Setup is not complete — and the Console stays a wall — until this is
    // non-null. A canon-compatible extension of entity #33: the acknowledgement is a fact about
    // the ADMIN, not about any one code, so it cannot live on AdminRecoveryCode.
    recoveryCodesAcknowledgedAt: timestamp('recoveryCodesAcknowledgedAt', { withTimezone: true }),
  },
  (table) => [unique('uq_admin_user_google_subject').on(table.googleSubject)],
);

/**
 * AdminCredential (canon #34) — a WebAuthn passkey. Mandatory second factor; ≥2 passkeys are
 * required before the first single-passkey session is permitted (§13.4 recovery). A
 * decreasing signCount is a cloned-authenticator signal (phase 30's check, not a constraint).
 */
export const adminCredential = pgTable(
  'AdminCredential',
  {
    ...universalColumns,
    adminUserId: uuid('adminUserId').notNull(),
    credentialId: text('credentialId').notNull(), // WebAuthn credential id (base64url) — plain text, never citext
    publicKey: text('publicKey').notNull(),
    // WebAuthn's signature counter is an unsigned 32-bit int; its upper half does not fit a
    // signed int4, so bigint. Not money — no Minor suffix, and mode 'number' is safe here.
    signCount: bigint('signCount', { mode: 'number' }).notNull(),
    transports: text('transports').array(), // e.g. {internal, hybrid} — the authenticator's own claim
    aaguid: text('aaguid'),
    deviceLabel: text('deviceLabel'), // "Aarti's phone" — hers to name, phase 30's UI
    lastUsedAt: timestamp('lastUsedAt', { withTimezone: true }),
    revokedAt: timestamp('revokedAt', { withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: 'fk_admin_credential_admin_user_id',
      columns: [table.adminUserId],
      foreignColumns: [adminUser.id],
    }),
    index('idx_admin_credential_admin_user_id').on(table.adminUserId),
    unique('uq_admin_credential_credential_id').on(table.credentialId),
  ],
);

/**
 * AdminRecoveryCode (canon #43) — replaces the RECOVERY_CODE_HASH_LIST env var so Aarti can
 * regenerate codes herself at 11pm (NN-07). `codeHash` is salted per row and peppered with
 * RECOVERY_CODE_PEPPER via a slow KDF — all phase 30's; here it is an opaque text column.
 * NEVER unique, NEVER indexed for lookup: redemption walks the user's live rows and compares
 * in constant time. Ten rows per generation; regeneration revokes all outstanding rows and
 * writes ten new ones in one transaction. A recovery code only registers a NEW passkey — it
 * never grants a mutating session (§13.4).
 */
export const adminRecoveryCode = pgTable(
  'AdminRecoveryCode',
  {
    ...universalColumns,
    adminUserId: uuid('adminUserId').notNull(),
    codeHash: text('codeHash').notNull(),
    usedAt: timestamp('usedAt', { withTimezone: true }), // single-use
    revokedAt: timestamp('revokedAt', { withTimezone: true }), // set atomically on regeneration
  },
  (table) => [
    foreignKey({
      name: 'fk_admin_recovery_code_admin_user_id',
      columns: [table.adminUserId],
      foreignColumns: [adminUser.id],
    }),
    index('idx_admin_recovery_code_admin_user_id').on(table.adminUserId),
    // Phase 31a §2.1: redemption reads "this admin's UNUSED rows" and the cool-down projection
    // reads `max(usedAt)` for this admin. Both are (adminUserId, usedAt). NOT a lookup index on
    // codeHash — there is none, and there never will be: a hash you can look up is a hash you
    // can probe.
    index('idx_admin_recovery_code_admin_user_id_used_at').on(table.adminUserId, table.usedAt),
  ],
);
