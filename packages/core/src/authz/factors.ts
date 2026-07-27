import type { GuardedActionClass } from './guarded-actions';

/**
 * core/authz/factors — what a `Session` row carries about WHO is on the other end
 * (canon §8.2 #25 `Session.factorsJson`, #33 `AdminUser.role`).
 */

/**
 * Canon #33's `role` enum, as a TypeScript union. There is exactly ONE admin role enum in this
 * build; the Postgres type is `admin_role` in `db/schema/enums.ts` and these are its values.
 *
 * §13.7: STAFF ROLES ARE DORMANT AT LAUNCH. The principal CARRIES `role` so that phase 32's
 * capability matrix has it available the day staff are switched on — and nothing in this
 * package branches on it. If you find yourself writing `if (role === …)` here, stop.
 */
export type AdminRole = 'OWNER' | 'STAFF_EDITOR' | 'STAFF_FULFILMENT' | 'STAFF_SUPPORT';

/**
 * `Session.factorsJson` for an ADMIN row.
 *
 * Canon #25 lists `google`, `passkey` and `stepUpAt`. `stepUpAt` is a PER-CLASS MAP rather than
 * a single instant because `SEC-ADM-07` requires step-up per action class: a fresh `PRICE`
 * assertion does not authorise a `REFUND`. That is a canon-compatible refinement of one field's
 * shape, not a new field.
 *
 * `pendingChallenge` is the single-use WebAuthn challenge, cleared the moment it is verified
 * (31b/31c). It is a nonce, never a credential, and it is never logged.
 */
export type AdminFactors = {
  readonly google: boolean;
  readonly passkey: boolean;
  /** ISO-8601 instants, one per class. Written ONLY by `admin.stepUp(actionClass)` (31c). */
  readonly stepUpAt: Partial<Record<GuardedActionClass, string>>;
  readonly pendingChallenge?: string;
  /** ISO-8601. 120 s after the challenge was minted (31c). */
  readonly pendingChallengeExpiresAt?: string;
};
