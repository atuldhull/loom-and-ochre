import 'server-only';

import type { AdminDenialCode } from '@repo/core/authz';
import {
  ADMIN_ACTION_DENIED_ACTION,
  createAdminAuditStore,
  type AdminAuditStore,
  type Executor,
} from '@repo/db/repositories/admin-audit';
import type { AuditExecutor } from '@repo/db/repositories/audit';

import { withDenialAudit } from '../actions/_kernel/audit';

import { consoleDatabase } from './database';

/**
 * THE ONLY PLACE `apps/console` WRITES TO `AuditLog` (phase 30e §2.3).
 *
 * Two functions, two rows, and **no third way in**. There is no generic `writeAudit(action,
 * payload)` here on purpose: a generic writer would take whatever a caller handed it, and the
 * one thing this ledger must never hold is an email address, an ID token, a raw `state`, an
 * authorisation code or a session token (phase 30e constraint 7). Below, **it cannot** — the
 * parameter lists have no field for one. The constraint is enforced by the function signature,
 * not by a reviewer's memory.
 *
 * `AuditLog` is append-only and retained forever (canon §6 rule 8), which is exactly why
 * `SEC-228` says a stranger must not be able to make us write to it. So:
 *
 *   - a rate-limited completion writes **nothing** (the limiter runs first — §2.2 step 2);
 *   - a completion that never produced a JWKS-verified `sub` — a forged or absent `state`, a
 *     failed exchange, a bad signature, a bad `nonce`, an expired `exp` — writes **nothing**,
 *     because that is the unauthenticated path and anyone on the internet can walk it;
 *   - a completion Google DID authenticate, which the two gates of D5 then refused, writes
 *     **exactly one** `admin.signInRejected` row;
 *   - a successful sign-in writes **exactly one** `admin.signIn` row.
 *
 * Phase 33 owns the owner alert (`SEC-239`); the counter it will read is incremented by the
 * callback, and no `AlertEvent` row, email or alert pipeline is created here or anywhere in
 * phase 30.
 */

/** The two action names. Phase 32 owns the wider action vocabulary; these two are the door's. */
export const ADMIN_SIGN_IN_ACTION = 'admin.signIn';
export const ADMIN_SIGN_IN_REJECTED_ACTION = 'admin.signInRejected';

/** Canon entity 35: `entityType` is the noun, `entityId` its id. The door is about `AdminUser`. */
const ADMIN_USER_ENTITY = 'AdminUser';

/**
 * `AuditLog.entityId` is `uuid NOT NULL` (canon entity 35) and phase 30e §2.3 forbids relaxing
 * it. A rejection frequently has no `AdminUser` row to point at — `NOT_ALLOWLISTED` and
 * `NO_ADMIN_USER` are precisely the cases where none exists — so the nil UUID stands for "this
 * row is about the admin door, and there was nobody behind it". It is a legal UUID, it can
 * never collide with a v7 id, and it keeps the column honest instead of nullable.
 */
export const NIL_UUID = '00000000-0000-0000-0000-000000000000';

/** The three reasons `evaluateAdminGate` can refuse. Nothing else ever reaches the ledger. */
export type AdminSignInRejectionReason =
  'NOT_ALLOWLISTED' | 'NO_ADMIN_USER' | 'INACTIVE_ADMIN_USER';

export type AdminAuditWriter = {
  writeAdminSignInRejected(input: {
    /** The JWKS-verified Google subject. The ONLY identifier that reaches this ledger. */
    readonly sub: string;
    readonly reason: AdminSignInRejectionReason;
    /** The matched row's id where one exists (`INACTIVE_ADMIN_USER`); otherwise `null`. */
    readonly adminUserId: string | null;
    readonly ip: string | null;
    readonly userAgent: string | null;
  }): Promise<void>;

  writeAdminSignIn(input: {
    readonly adminUserId: string;
    readonly ip: string | null;
    readonly userAgent: string | null;
  }): Promise<void>;
};

export function createAdminAuditWriter(executor: Executor): AdminAuditWriter {
  const store: AdminAuditStore = createAdminAuditStore(executor);

  return {
    async writeAdminSignInRejected(input): Promise<void> {
      await store.insert({
        at: new Date(),
        // Nobody is signed in during a rejection, so the actor is the system that refused —
        // never the person who failed, who is by definition not an actor here.
        actorType: 'SYSTEM',
        actorId: null,
        mode: 'SYSTEM',
        entityType: ADMIN_USER_ENTITY,
        entityId: input.adminUserId ?? NIL_UUID,
        action: ADMIN_SIGN_IN_REJECTED_ACTION,
        // `{ sub, reason }` and nothing else — §2.3's table, exactly.
        afterJson: { sub: input.sub, reason: input.reason },
        ip: input.ip,
        userAgent: input.userAgent,
      });
    },

    async writeAdminSignIn(input): Promise<void> {
      await store.insert({
        at: new Date(),
        actorType: 'OWNER',
        actorId: input.adminUserId,
        mode: 'CONSOLE',
        entityType: ADMIN_USER_ENTITY,
        entityId: input.adminUserId,
        action: ADMIN_SIGN_IN_ACTION,
        // No payload. Who signed in is `actorId`; from where is `ip`. There is nothing else
        // about a sign-in that is anybody's business, and a `sub` here would be a second copy
        // of an identifier the rejection row already keeps for the cases that need it.
        afterJson: null,
        ip: input.ip,
        userAgent: input.userAgent,
      });
    },
  };
}

/** The writer bound to the console's own pool. The callback binds a transaction of its own. */
export const adminAudit: AdminAuditWriter = createAdminAuditWriter(consoleDatabase.db);

/**
 * THE GATE'S LEDGER ROW (phase 31b §2.3; `SEC-228`, AC-S1b).
 *
 * A denial of an **AUTHENTICATED** caller is history: someone with a real session tried
 * something they were not allowed to do, and that is exactly what the D5 forensic promise is
 * for. A denial of an **UNAUTHENTICATED** caller is traffic — it writes nothing at all, and the
 * gate never calls this function on that path.
 *
 * **Deduplicated on `(actorId, action, minute)`**: 10,000 identical denials in one minute leave
 * ONE row. Without that, a stuck client or a stolen session could pump unbounded, unprunable
 * rows into a table with no `DELETE` grant (`SEC-246`, `SEC-249`, `SEC-254`'s stated bound).
 *
 * **PHASE 32c MOVED THE COLLAPSE INTO THE DATABASE.** Phase 31b did it with a `SELECT` followed
 * by an `INSERT`, and said so out loud: under true concurrency two callers both see "no row" and
 * both write one — a race with itself under exactly the concurrency that makes a flood a flood.
 * 32b shipped `uq_auditlog_dedupekey`, so the check is now `ON CONFLICT DO NOTHING` against a
 * partial unique index (`withDenialAudit`), and `createAdminDenialAuditStore`/`hasDenialInWindow`
 * are **retired** rather than kept beside it. `DO NOTHING` is not an `UPDATE`, so
 * `audit_log_immutable()` is never tripped by the conflict path.
 */
export type AdminDenialAuditWriter = {
  writeAdminActionDenied(input: {
    readonly adminUserId: string;
    /** The action she tried to call. It lives in `afterJson`, never in `action`. */
    readonly deniedAction: string;
    readonly code: AdminDenialCode;
    readonly at: Date;
    readonly ip: string | null;
    readonly userAgent: string | null;
  }): Promise<void>;
};

export function createAdminDenialAuditWriter(executor: AuditExecutor): AdminDenialAuditWriter {
  return {
    async writeAdminActionDenied(input): Promise<void> {
      await withDenialAudit(executor, {
        at: input.at,
        // She IS the owner — a denial does not stop her being the actor. `SYSTEM` is for the
        // sign-in rejections, where by definition nobody was signed in.
        actorType: 'OWNER',
        actorId: input.adminUserId,
        mode: 'CONSOLE',
        entityType: ADMIN_USER_ENTITY,
        entityId: input.adminUserId,
        action: ADMIN_ACTION_DENIED_ACTION,
        // Part of the dedupe key, which the DATABASE builds. The attempted name never goes in
        // the `action` column: `action` says what happened to the ledger's reader, and what
        // happened is that a call was refused.
        deniedAction: input.deniedAction,
        // The attempted name and the gate's reason. **No session token, no cookie, no payload** —
        // the caller's payload is never read, so there is nothing of it to write down.
        afterJson: { action: input.deniedAction, code: input.code },
        ip: input.ip,
        userAgent: input.userAgent,
      });
    },
  };
}

/** Bound to the console's own pool. A caller inside a transaction hands its own executor. */
export const adminDenialAudit: AdminDenialAuditWriter = createAdminDenialAuditWriter(
  consoleDatabase.db,
);

/**
 * THE THREE SESSION ACTIONS' LEDGER ROWS (phase 31b §2.4; DM-05, `FR-ADMIN-031`).
 *
 * `FR-ADMIN-031` says the revocation "is audit-logged", and canon §6 rule 8 says the row is
 * written **in the same transaction as the mutation — if the audit write fails, the mutation
 * fails.** So this writer takes an `Executor`, and the actions hand it their transaction.
 *
 * Phase 30d's `/api/admin/signout` deliberately wrote no row, because the action vocabulary did
 * not exist yet. It does now, so these three names are it, and the route goes through the
 * action rather than round the side of it.
 */
export const SESSION_REVOKE_ACTION = 'session.revoke';
export const SESSION_REVOKE_ALL_ACTION = 'session.revokeAll';
export const SESSION_SIGN_OUT_ACTION = 'session.signOut';

export type AdminSessionAuditAction =
  typeof SESSION_REVOKE_ACTION | typeof SESSION_REVOKE_ALL_ACTION | typeof SESSION_SIGN_OUT_ACTION;

export type AdminSessionAuditWriter = {
  writeSessionRevocation(input: {
    readonly action: AdminSessionAuditAction;
    readonly adminUserId: string;
    /** `Session` for a single revocation; `AdminUser` for "sign out everywhere". */
    readonly entityType: 'Session' | 'AdminUser';
    readonly entityId: string;
    readonly at: Date;
    readonly ip: string | null;
    readonly userAgent: string | null;
  }): Promise<void>;
};

/**
 * THE SEVEN PASSKEY / RECOVERY LEDGER ROWS (phase 31c §2.2; DM-05, canon §6 rule 8).
 *
 * Every one of the seven actions writes exactly one row **in the same transaction as its
 * mutation** — and if the ledger write fails, the mutation fails with it.
 *
 * **WHAT THESE ROWS MAY NOT CONTAIN, enforced by the parameter list and not by memory:** a
 * challenge, a recovery code, a code hash, a public key, a session token. There is no field here
 * for one. `credentialId` is present because "which passkey did she enrol, and which one
 * asserted" is the whole forensic value of the row, and a WebAuthn credential id is a public
 * identifier the browser hands to any origin that asks — it is not a secret.
 */
export const ADMIN_BEGIN_PASSKEY_REGISTRATION_ACTION = 'admin.beginPasskeyRegistration';
export const ADMIN_REGISTER_PASSKEY_ACTION = 'admin.registerPasskey';
export const ADMIN_BEGIN_ASSERTION_ACTION = 'admin.beginAssertion';
export const ADMIN_ASSERT_PASSKEY_ACTION = 'admin.assertPasskey';
export const ADMIN_STEP_UP_ACTION = 'admin.stepUp';
export const ADMIN_GENERATE_RECOVERY_CODES_ACTION = 'admin.generateRecoveryCodes';
export const ADMIN_ACKNOWLEDGE_RECOVERY_CODES_ACTION = 'admin.acknowledgeRecoveryCodes';
/**
 * An assertion we REFUSED — today only for a `signCount` regression, which also revokes the
 * session. It is its own action name for the reason `admin.signInRejected` is (phase 30e §2.3):
 * an accepted assertion and a rejected one must never be the same row shape, or the ledger
 * cannot answer "did anybody get in?" without a join.
 */
export const ADMIN_CREDENTIAL_REJECTED_ACTION = 'admin.credentialRejected';
/**
 * Phase 31d's two names. `admin.recoveryCodeUsed` is `PAGE-ADM-01`'s own Data section, verbatim;
 * `admin.revokeCredential` is `domain.verb` for AC-02.4's refusal-guarded revocation.
 *
 * **Neither row can hold a code.** `writeAuthEvent`'s `detail` union has no shape for one, and
 * the revocation row carries the PUBLIC WebAuthn credential id — the same identifier the browser
 * hands to any origin that asks.
 */
export const ADMIN_RECOVERY_CODE_USED_ACTION = 'admin.recoveryCodeUsed';
export const ADMIN_REVOKE_CREDENTIAL_ACTION = 'admin.revokeCredential';

export type AdminAuthAuditAction =
  | typeof ADMIN_BEGIN_PASSKEY_REGISTRATION_ACTION
  | typeof ADMIN_REGISTER_PASSKEY_ACTION
  | typeof ADMIN_BEGIN_ASSERTION_ACTION
  | typeof ADMIN_ASSERT_PASSKEY_ACTION
  | typeof ADMIN_STEP_UP_ACTION
  | typeof ADMIN_GENERATE_RECOVERY_CODES_ACTION
  | typeof ADMIN_ACKNOWLEDGE_RECOVERY_CODES_ACTION
  | typeof ADMIN_CREDENTIAL_REJECTED_ACTION
  | typeof ADMIN_RECOVERY_CODE_USED_ACTION
  | typeof ADMIN_REVOKE_CREDENTIAL_ACTION;

export type AdminAuthAuditWriter = {
  writeAuthEvent(input: {
    readonly action: AdminAuthAuditAction;
    readonly adminUserId: string;
    /** `AdminCredential` when the row is about one passkey; `AdminUser` otherwise. */
    readonly entityType: 'AdminCredential' | 'AdminUser';
    readonly entityId: string;
    readonly at: Date;
    readonly ip: string | null;
    readonly userAgent: string | null;
    /**
     * The public WebAuthn credential id, the step-up class, or the number of codes written —
     * facts about WHAT happened. **Never a challenge and never a code**: the type below has no
     * shape that could hold one.
     */
    readonly detail?:
      | { readonly credentialId: string }
      | { readonly actionClass: string }
      | { readonly codeCount: number };
  }): Promise<void>;
};

export function createAdminAuthAuditWriter(executor: Executor): AdminAuthAuditWriter {
  const audit = createAdminAuditStore(executor);

  return {
    async writeAuthEvent(input): Promise<void> {
      await audit.insert({
        at: input.at,
        actorType: 'OWNER',
        actorId: input.adminUserId,
        mode: 'CONSOLE',
        entityType: input.entityType,
        entityId: input.entityId,
        action: input.action,
        afterJson: input.detail ?? null,
        ip: input.ip,
        userAgent: input.userAgent,
      });
    },
  };
}

export function createAdminSessionAuditWriter(executor: Executor): AdminSessionAuditWriter {
  const audit = createAdminAuditStore(executor);

  return {
    async writeSessionRevocation(input): Promise<void> {
      await audit.insert({
        at: input.at,
        actorType: 'OWNER',
        actorId: input.adminUserId,
        mode: 'CONSOLE',
        entityType: input.entityType,
        entityId: input.entityId,
        action: input.action,
        // No payload. WHAT was revoked is `entityId`, WHO did it is `actorId`, and there is
        // nothing else about a revocation that is anybody's business — least of all a token.
        afterJson: null,
        ip: input.ip,
        userAgent: input.userAgent,
      });
    },
  };
}
