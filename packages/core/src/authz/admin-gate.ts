import type { AdminFactors, AdminRole } from './factors';
import type { AdminActionSpec } from './guarded-actions';
import { BOOTSTRAP_ALLOWED, COOLDOWN_BLOCKED, SETUP_ALLOWED } from './guarded-actions';

/**
 * core/authz/admin-gate — the seven-step, default-deny authorisation kernel (phase 31a §2.2).
 *
 * `_context.md` §6.3: load session → derive mode → check the matrix → check ownership → act.
 * This is the middle of that sentence, written down once, as a PURE FUNCTION: no database, no
 * HTTP, no env, no clock (`now` is a parameter), no `any`, and no exceptions — a denial is a
 * VALUE. 31b's `assertAdminAction` is the only thing that will call it; the entity-ownership
 * and per-capability halves are phase 32's.
 *
 * THE ORDER OF THE SEVEN STEPS IS THE SECURITY PROPERTY, not a style choice. Read §2.2 of the
 * phase file before moving one.
 */

export type AdminPrincipal = {
  readonly adminUserId: string;
  /** Carried, never branched on (§13.7 — staff roles are dormant at launch). */
  readonly role: AdminRole;
  readonly isActive: boolean;
  readonly factors: AdminFactors;
  /** `AdminCredential` rows for this admin WHERE `revokedAt IS NULL`. */
  readonly passkeyCount: number;
  /** `AdminUser.recoveryCodesAcknowledgedAt !== null`. */
  readonly recoveryCodesAcknowledged: boolean;
  /**
   * A PROJECTION, computed on every principal load as
   * `max(AdminRecoveryCode.usedAt) + RECOVERY_COOLDOWN_HOURS`, or `null` when no row has ever
   * been used. There is no stored flag and nothing "clears" it — a flag would be a second
   * source of truth that can be wrong (canon §7.8's reasoning, applied to auth).
   */
  readonly recoveryCooldownUntil: Date | null;
};

export type AdminDenialCode =
  | 'NO_SESSION'
  | 'INACTIVE_ADMIN'
  | 'NO_PASSKEY_FACTOR'
  | 'NOT_BOOTSTRAP_ACTION'
  | 'SETUP_INCOMPLETE'
  | 'STEP_UP_REQUIRED'
  | 'RECOVERY_COOLDOWN';

export type GateDecision =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly code: AdminDenialCode; readonly until?: Date };

const ALLOW: GateDecision = { allowed: true };

const MINUTE_MS = 60_000;

function deny(code: AdminDenialCode, until?: Date): GateDecision {
  return until === undefined ? { allowed: false, code } : { allowed: false, code, until };
}

/**
 * Is the recorded step-up for `stepUpAt` still fresh at `now`?
 *
 * Default deny in every ambiguous case: an absent entry, an unparseable instant, and an instant
 * in the FUTURE (clock skew, or a forged `factorsJson`) all fail. `stepUpTtlMinutes = 0` fails
 * everything, because `0 < 0` is false — that is deliberate and is an acceptance criterion.
 *
 * **Exported for phase 32e's `audit.undo`** (`actions/audit.ts`), which inherits the undone
 * action's step-up class and must judge freshness by EXACTLY this rule — so undoing a `PRICE`
 * change demands a fresh `PRICE` tap on the same TTL and the same future/unparseable/`ttl=0`
 * edges. One definition, reused; a second copy in the undo path is a place for the two to drift.
 */
export function stepUpIsFresh(recordedIso: string | undefined, stepUpTtlMinutes: number, now: Date) {
  if (recordedIso === undefined) return false;

  const recordedMs = Date.parse(recordedIso);
  if (Number.isNaN(recordedMs)) return false;

  const ageMs = now.getTime() - recordedMs;
  if (ageMs < 0) return false;

  return ageMs < stepUpTtlMinutes * MINUTE_MS;
}

export function evaluateAdminAction(
  p: AdminPrincipal,
  spec: AdminActionSpec,
  stepUpTtlMinutes: number,
  now: Date,
): GateDecision {
  // ---- 1. Deactivation beats everything, including bootstrap and including a read. -----------
  // `AdminUser.isActive = false` is gate 2 of D5 and the lever that works without a deploy. If
  // it did not run first, a revoked owner could still read the shop's books.
  if (p.isActive !== true) {
    return deny('INACTIVE_ADMIN');
  }

  // ---- 2. Reads are not gated here. ----------------------------------------------------------
  // Per-entity read scoping is phase 32's capability matrix. This kernel is about mutations.
  if (spec.mutating === false) {
    return ALLOW;
  }

  // ---- 3. The half-authenticated session (SEC-215, AC-S3). ----------------------------------
  // Google alone is one factor. Such a session can do the six things that lead to a passkey and
  // NOTHING else — no setup check, no cool-down check, no step-up check, because there is
  // nothing left for those to protect.
  if (p.factors.passkey === false) {
    if (BOOTSTRAP_ALLOWED.includes(spec.name)) {
      return ALLOW;
    }
    return deny('NO_PASSKEY_FACTOR');
  }

  // ---- 4. Setup is a wall (ADM-021, AC-02.1). ------------------------------------------------
  // Two passkeys (so losing one device is not a lockout) and an acknowledged set of recovery
  // codes. Until both are true the Console does nothing but finish setting itself up. The four
  // exemptions SKIP steps 5–7: during setup there is no way to obtain a `CREDENTIAL` step-up
  // that is not the ceremony she is already performing.
  if (p.passkeyCount < 2 || !p.recoveryCodesAcknowledged) {
    if (SETUP_ALLOWED.includes(spec.name)) {
      return ALLOW;
    }
    return deny('SETUP_INCOMPLETE');
  }

  // ---- 5. The recovery cool-down (SEC-218). --------------------------------------------------
  // 24 h after a recovery code is redeemed, the four dangerous classes are frozen. `CREDENTIAL`
  // is not among them on purpose — see COOLDOWN_BLOCKED.
  if (
    spec.guarded !== undefined &&
    COOLDOWN_BLOCKED.includes(spec.guarded) &&
    p.recoveryCooldownUntil !== null &&
    now < p.recoveryCooldownUntil
  ) {
    return deny('RECOVERY_COOLDOWN', p.recoveryCooldownUntil);
  }

  // ---- 6. Step-up, per class (SEC-231, SEC-ADM-07). ------------------------------------------
  // A fresh assertion is required before every guarded action "regardless of how recently she
  // signed in" — which is why the sign-in assertion writes NO `stepUpAt` entry at all, and why
  // a fresh `PRICE` entry cannot satisfy a `REFUND` action. Only `admin.stepUp(actionClass)`
  // (31c) ever writes one, and it writes exactly one class.
  if (spec.guarded !== undefined) {
    if (!stepUpIsFresh(p.factors.stepUpAt[spec.guarded], stepUpTtlMinutes, now)) {
      return deny('STEP_UP_REQUIRED');
    }
  }

  // ---- 7. Allow. Every other path above is an explicit deny with a code. ---------------------
  return ALLOW;
}
