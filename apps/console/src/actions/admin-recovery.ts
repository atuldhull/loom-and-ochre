import 'server-only';

import { nodeScrypt } from '@repo/adapter-local/node-scrypt';
import {
  generateRecoveryCodes,
  hashNewRecoveryCode,
  RECOVERY_CODE_COUNT,
  verifyRecoveryCode,
  type AdminActionSpec,
  type RecoveryCodeCryptoPort,
} from '@repo/core/authz';
import {
  createAdminRecoveryCodeStore,
  type AdminRecoveryCodeRecord,
} from '@repo/db/repositories/admin-recovery-code';
import { createAdminSessionStore } from '@repo/db/repositories/admin-session';
import { createAdminUserStore } from '@repo/db/repositories/admin-user';

import { env } from '../env';
import { adminAlerts, createAdminAlertWriter } from '../server/alerts';
import {
  ADMIN_ACKNOWLEDGE_RECOVERY_CODES_ACTION,
  ADMIN_GENERATE_RECOVERY_CODES_ACTION,
  ADMIN_RECOVERY_CODE_USED_ACTION,
  createAdminAuthAuditWriter,
} from '../server/audit';
import { consoleDatabase } from '../server/database';
import {
  checkRecoveryRedemptionLimit,
  recoveryLockResetAt,
  type RecoveryLimitVerdict,
} from '../server/rate-limit';
import { mintAdminSession } from '../server/session';

import {
  assertAdminAction as defaultAssertAdminAction,
  type AdminActionRequest,
  type AssertAdminAction,
} from './_guard';

/**
 * THE THREE RECOVERY-CODE ACTIONS (phases 31c and 31d; `FR-ADMIN-005`, canon §13.4, `SEC-218`,
 * `SEC-ADM-04`, `SEC-ADM-06`, `AC-02.2`, `AC-02.3`).
 *
 * `admin.generateRecoveryCodes` · `admin.acknowledgeRecoveryCodes` · **`admin.redeemRecoveryCode`
 * (31d)**.
 *
 * **THE FOUR RULES:**
 *
 * 1. **The plaintext exists for exactly one round trip.** It is returned once, in the action's
 *    response, and is never stored, never logged, never emailed and never re-fetchable. What
 *    reaches Postgres is ten salted, peppered scrypt hashes.
 * 2. **Regeneration is ATOMIC AT THE ACTION** (AC-02.3): the revocation of the old ten, the
 *    insert of the new ten and the `AuditLog` row are ONE transaction. Ten codes that do not
 *    work, or twenty that all do, are both worse than doing nothing.
 * 3. **Acknowledgement is proven, never claimed** (AC-S5). The server verifies the owner's typed
 *    copy of the TENTH code, constant-time, against that row's hash. `POST {"acknowledged":true}`
 *    acknowledges nothing, because there is no field in the input below that says so.
 * 4. **A typo reveals nothing and enables nothing.** One error code for every wrong answer.
 *
 * **Nothing in this file logs.** Not a code, not a hash, not the pepper.
 */

export const GENERATE_RECOVERY_CODES_SPEC: AdminActionSpec = {
  name: ADMIN_GENERATE_RECOVERY_CODES_ACTION,
  mutating: true,
  // §2.2, declared unconditionally for the same reason `admin.registerPasskey` is: the gate is
  // the only place the bootstrap/setup conditionality is allowed to live. During setup the name
  // is in `SETUP_ALLOWED` and skips the step-up test; afterwards, regenerating the codes that
  // are the last way into the shop demands a fresh `CREDENTIAL` assertion.
  guarded: 'CREDENTIAL',
};

/**
 * Not guarded, and deliberately so: acknowledging is the owner saying "I have written these
 * down". It is in `SETUP_ALLOWED` (31a's flagged `ADM-021` gap) because it is itself a mutation
 * and setup can never complete while mutations are blocked.
 */
export const ACKNOWLEDGE_RECOVERY_CODES_SPEC: AdminActionSpec = {
  name: ADMIN_ACKNOWLEDGE_RECOVERY_CODES_ACTION,
  mutating: true,
};

/**
 * `admin.redeemRecoveryCode` — the ACTION name (31a's `BOOTSTRAP_ALLOWED` already lists it).
 * `admin.recoveryCodeUsed` is the LEDGER name, because `PAGE-ADM-01`'s Data section spells the
 * audit row that way; the two are deliberately different words for the attempt and the fact.
 */
export const ADMIN_REDEEM_RECOVERY_CODE_ACTION = 'admin.redeemRecoveryCode';

/**
 * **No `guarded` class, and it is in `BOOTSTRAP_ALLOWED` and NOT in `SETUP_ALLOWED` — both on
 * purpose.** A redemption is performed BY a `factors.passkey === false` session (that is the
 * whole point: every passkey is gone), and such a session is answered by the gate's step 3, which
 * never reaches the setup wall at step 4. Adding a sixth name to `SETUP_ALLOWED` would widen the
 * wall for a case that cannot occur.
 *
 * It is not `guarded: 'CREDENTIAL'` either: a step-up is a fresh passkey assertion, and requiring
 * one to recover from having no passkey is a loop.
 */
export const REDEEM_RECOVERY_CODE_SPEC: AdminActionSpec = {
  name: ADMIN_REDEEM_RECOVERY_CODE_ACTION,
  mutating: true,
};

export type AdminRecoveryErrorCode =
  /** She pressed "I have saved these codes" before any codes existed. */
  | 'NO_RECOVERY_CODES'
  /** The typed tenth code did not match. It says nothing about how close it was. */
  | 'RECOVERY_CODE_MISMATCH'
  /**
   * `SEC-ADM-04`: the recovery path is locked. **One code for "wrong code while locked" and
   * "right code while locked" alike** — the lock is checked before anything is compared, so a
   * locked-out attacker learns nothing about whether the code he holds is live.
   */
  | 'RECOVERY_RATE_LIMITED';

export class AdminRecoveryError extends Error {
  public readonly code: AdminRecoveryErrorCode;
  /** `RECOVERY_RATE_LIMITED` only: when the fixed 24 h window ends. `null` otherwise. */
  public readonly retryAt: Date | null;

  public constructor(code: AdminRecoveryErrorCode, retryAt: Date | null = null) {
    super(code);
    this.name = 'AdminRecoveryError';
    this.code = code;
    this.retryAt = retryAt;
    Object.setPrototypeOf(this, AdminRecoveryError.prototype);
  }
}

/** The ten plaintext codes, in the order they are displayed. Returned ONCE and never again. */
export type GeneratedRecoveryCodes = { readonly codes: readonly string[] };

/** The rotated cookie the caller must return to the browser. Same shape 31c's ceremonies use. */
export type RedeemedRecoveryCode = { readonly rawToken: string };

export type AdminRecoveryActionDeps = {
  readonly assertAdminAction: AssertAdminAction;
  readonly auditWriter: typeof createAdminAuthAuditWriter;
  /** The KDF, through 31a's port. The specs use the REAL adapter — never a fake. */
  readonly crypto: RecoveryCodeCryptoPort;
  readonly pepper: string;
  /** `SEC-ADM-04`'s recovery bucket, through phase 30's fail-closed limiter. Never a second one. */
  readonly checkRecoveryLimit: (adminUserId: string) => Promise<RecoveryLimitVerdict>;
  readonly alerts: Pick<typeof adminAlerts, 'writeRecoveryCodeUsed' | 'writeRecoveryPathLocked'>;
  readonly alertWriter: typeof createAdminAlertWriter;
  readonly now: () => Date;
};

const DEFAULT_DEPS: AdminRecoveryActionDeps = {
  assertAdminAction: defaultAssertAdminAction,
  auditWriter: createAdminAuthAuditWriter,
  crypto: nodeScrypt,
  pepper: env.RECOVERY_CODE_PEPPER,
  checkRecoveryLimit: checkRecoveryRedemptionLimit,
  alerts: adminAlerts,
  alertWriter: createAdminAlertWriter,
  now: () => new Date(),
};

export function createAdminRecoveryActions(overrides: Partial<AdminRecoveryActionDeps> = {}) {
  const deps: AdminRecoveryActionDeps = { ...DEFAULT_DEPS, ...overrides };

  return {
    /**
     * `admin.generateRecoveryCodes` — ten codes, shown once.
     *
     * The hashing happens BEFORE the transaction opens: ten scrypt derivations at N=16384 take
     * about a second, and holding a Postgres connection open through them would be a connection
     * spent on arithmetic. The transaction that follows is three statements long.
     */
    async generateRecoveryCodes(request: AdminActionRequest): Promise<GeneratedRecoveryCodes> {
      const context = await deps.assertAdminAction(GENERATE_RECOVERY_CODES_SPEC, request);
      const at = deps.now();

      const codes = generateRecoveryCodes(deps.crypto);
      const hashes = codes.map((code) => hashNewRecoveryCode(code, deps.pepper, deps.crypto));

      await consoleDatabase.db.transaction(async (tx) => {
        // AC-02.3: revoke-all + insert-ten, and now the ledger row too, in ONE transaction.
        // `replaceAll` opens a nested transaction, which Postgres runs as a savepoint — so the
        // repository keeps its own guarantee and the action's is strictly stronger.
        await createAdminRecoveryCodeStore(tx).replaceAll(context.adminUserId, hashes, at);
        await deps.auditWriter(tx).writeAuthEvent({
          action: ADMIN_GENERATE_RECOVERY_CODES_ACTION,
          adminUserId: context.adminUserId,
          entityType: 'AdminUser',
          entityId: context.adminUserId,
          at,
          ip: context.ip,
          userAgent: context.userAgent,
          // HOW MANY, never which. A code, a hash and a salt all have no home in this ledger.
          detail: { codeCount: hashes.length },
        });
      });

      return { codes };
    },

    /**
     * `admin.acknowledgeRecoveryCodes` — the wall comes down here, and only here.
     *
     * `PAGE-ADM-02`: **`I have saved these codes` is enabled only after she types the tenth
     * code**, and the check is server-side and constant-time against that row's hash. The tenth
     * is `listLive`'s last row, and `listLive` orders by `(createdAt, id)` — UUID v7, monotonic
     * within a millisecond — so "the tenth" means the same row on every read.
     */
    async acknowledgeRecoveryCodes(
      input: { readonly code: string },
      request: AdminActionRequest,
    ): Promise<void> {
      const context = await deps.assertAdminAction(ACKNOWLEDGE_RECOVERY_CODES_SPEC, request);
      const at = deps.now();

      const live = await createAdminRecoveryCodeStore(consoleDatabase.db).listLive(
        context.adminUserId,
      );

      // THE TENTH LIVE ROW, and one guard rather than two. A generation is exactly ten rows
      // (`replaceAll` refuses any other count), so "there is no tenth row" is precisely "she has
      // not pressed Show my recovery codes yet" — and a second `live.length !== 10` check in
      // front of it would be a branch no test could ever reach, which on an auth path is worse
      // than no branch at all (31a's ruling on `parseStoredHash`, applied again).
      const tenth = live[RECOVERY_CODE_COUNT - 1];
      if (tenth === undefined) throw new AdminRecoveryError('NO_RECOVERY_CODES');

      if (!verifyRecoveryCode(input.code, tenth.codeHash, deps.pepper, deps.crypto)) {
        // One answer for a typo, a code from the PREVIOUS generation, and a guess. It reveals
        // nothing about how close the attempt was, and it enables nothing.
        throw new AdminRecoveryError('RECOVERY_CODE_MISMATCH');
      }

      await consoleDatabase.db.transaction(async (tx) => {
        await createAdminUserStore(tx).setRecoveryCodesAcknowledged(context.adminUserId, at);
        await deps.auditWriter(tx).writeAuthEvent({
          action: ADMIN_ACKNOWLEDGE_RECOVERY_CODES_ACTION,
          adminUserId: context.adminUserId,
          entityType: 'AdminUser',
          entityId: context.adminUserId,
          at,
          ip: context.ip,
          userAgent: context.userAgent,
        });
      });
    },

    /**
     * `admin.redeemRecoveryCode` — **the recovery path, and it is not a backdoor** (`SEC-218`,
     * `SEC-ADM-06`, phase 31d §2.1, AC-1, AC-1b, AC-3).
     *
     * **A CODE IS A SECOND FACTOR, NOT A BYPASS OF THE FIRST.** The first line is the gate, so a
     * caller without a live, Google-authenticated, allowlisted, active session never reaches the
     * comparison — the code alone opens nothing at all.
     *
     * **WHAT IT GRANTS IS ALMOST NOTHING**, and that is the design. The session it mints carries
     * `{google: true, passkey: false}`, so the gate's step 3 permits only `BOOTSTRAP_ALLOWED` —
     * in practice `admin.registerPasskey`. The 24-hour freeze on prices, deletions, refunds and
     * settings is NOT granted or withheld here: it is a PROJECTION over `max(usedAt)`, recomputed
     * on every principal load, and burning the row below is the only thing this action does to
     * cause it. There is no cool-down column and nothing clears it.
     *
     * **THE BURN IS A CONDITIONAL WRITE** (AC-1b). Two concurrent redemptions of the same code
     * both verify — the KDF is a pure function — and then serialise on
     * `UPDATE … WHERE id = $1 AND "usedAt" IS NULL`. Exactly one matches a row; the loser is
     * refused like any wrong code and its whole transaction rolls back, so there is never a second
     * ledger row, a second alert pair or a second session.
     */
    async redeemRecoveryCode(
      input: { readonly code: string },
      request: AdminActionRequest,
    ): Promise<RedeemedRecoveryCode> {
      const context = await deps.assertAdminAction(REDEEM_RECOVERY_CODE_SPEC, request);
      const at = deps.now();

      // ---- `SEC-ADM-04`, BEFORE anything is compared. ----------------------------------------
      // Ordering is the security property: a locked-out caller must not be able to use the
      // difference between "wrong code" and "right code" as an oracle, and the limiter must count
      // the attempt whether or not the code was any good.
      const verdict = await deps.checkRecoveryLimit(context.adminUserId);
      if (verdict !== 'ALLOW') {
        if (verdict === 'JUST_LOCKED') {
          // Exactly one alert per 24 h window — the limiter, not this action, decides when.
          await deps.alerts.writeRecoveryPathLocked({
            adminUserId: context.adminUserId,
            ip: context.ip,
            userAgent: context.userAgent,
          });
        }
        throw new AdminRecoveryError('RECOVERY_RATE_LIMITED', recoveryLockResetAt(at.getTime()));
      }

      const live = await createAdminRecoveryCodeStore(consoleDatabase.db).listLive(
        context.adminUserId,
      );
      const matched = findMatchingCode(input.code, live, deps.pepper, deps.crypto);
      if (matched === null) throw new AdminRecoveryError('RECOVERY_CODE_MISMATCH');

      const record = await createAdminSessionStore(consoleDatabase.db).findById(context.sessionId);

      return consoleDatabase.db.transaction(async (tx) => {
        // 1. BURN, conditionally. The loser of a race matches no row and is refused here.
        const burned = await createAdminRecoveryCodeStore(tx).markUsed(matched.id, at);
        if (!burned) throw new AdminRecoveryError('RECOVERY_CODE_MISMATCH');

        // 2. Every session for this admin dies — including the one that just called (SEC-218 c).
        await createAdminSessionStore(tx).revokeAllForAdmin(context.adminUserId, at);

        // 3. The replacement, through the ONE mint path, on this transaction's connection.
        const minted = await mintAdminSession({
          adminUserId: context.adminUserId,
          ip: context.ip,
          userAgent: context.userAgent,
          city: record?.city ?? null,
          executor: tx,
          announceNewDevice: false,
        });

        // 4. The ledger row, same transaction (DM-05). It names the action and the actor and
        //    NOTHING about the code — `writeAuthEvent` has no field that could hold one.
        await deps.auditWriter(tx).writeAuthEvent({
          action: ADMIN_RECOVERY_CODE_USED_ACTION,
          adminUserId: context.adminUserId,
          entityType: 'AdminUser',
          entityId: context.adminUserId,
          at,
          ip: context.ip,
          userAgent: context.userAgent,
        });

        // 5. The two alert rows — canon §13.4 wants an email AND a phone call, and `channel`
        //    holds one value. Rows only; delivery is phase 33 and `sentAt` stays null.
        await deps.alertWriter(tx).writeRecoveryCodeUsed({
          adminUserId: context.adminUserId,
          sessionId: minted.sessionId,
          ip: context.ip,
          userAgent: context.userAgent,
          city: record?.city ?? null,
        });

        return { rawToken: minted.rawToken };
      });
    },
  };
}

/**
 * The live row this code matches, or `null`.
 *
 * **It walks EVERY row and never breaks out of the loop.** Short-circuiting on the first match
 * would make a code that happens to be first measurably faster to redeem than one that is tenth,
 * which is a timing oracle over the order of the set. The comparison inside `verifyRecoveryCode`
 * is already constant-time; this keeps the loop around it honest too.
 *
 * A used or revoked row can never appear here: `listLive` filters both in SQL, so a redeemed code
 * cannot be replayed even if this function is handed it.
 */
function findMatchingCode(
  code: string,
  live: readonly AdminRecoveryCodeRecord[],
  pepper: string,
  crypto: RecoveryCodeCryptoPort,
): AdminRecoveryCodeRecord | null {
  let matched: AdminRecoveryCodeRecord | null = null;
  for (const row of live) {
    if (verifyRecoveryCode(code, row.codeHash, pepper, crypto)) matched = row;
  }
  return matched;
}

/** The two actions, bound to the real gate, the real KDF and the real ledger. */
export const adminRecoveryActions = createAdminRecoveryActions();
