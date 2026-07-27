import { isAllowlisted } from './allowlist';

/**
 * core/admin-auth/gate — the whole admin admission decision, as one pure function
 * (phase 30b §2.1; PRD §24.5.1 SEC-210, GATE-09; `_context.md` D5).
 *
 * D5's TWO INDEPENDENT GATES:
 *   1. the Google `sub` appears in the server-side allowlist (an env value, deploy-time only);
 *   2. an `AdminUser` row exists for that `sub` AND `isActive` is true.
 * Either one alone revokes access on the very next request. That is the point of there being
 * two: removing an env entry does not require a database write, and deactivating a row does not
 * require a deploy. Aarti (or whoever is left holding this at 11pm) has two independent levers.
 *
 * This function reads NO env, touches NO database and throws for NO business outcome — a denial
 * is a value, not an exception. It is the only place the admission rule is written down, so
 * phase 30e's callback has nothing to decide for itself.
 */

export type AdminGateInput = {
  readonly sub: string;
  readonly allowlist: readonly string[];
  /** The row the caller looked up by `googleSubject`, or `null` when there is none. */
  readonly adminUser: { readonly id: string; readonly isActive: boolean } | null;
};

/**
 * `reason` is for the AUDIT LOG and for nothing else.
 *
 * `SEC-204`/`SEC-236`: every denial on the admin origin renders the same generic 404 after the
 * same delay, so a prober cannot tell "you are not on the list" from "your account is switched
 * off" from "there is no admin origin here". A caller that branches its RESPONSE on this field
 * has reintroduced the oracle; `tests/core/admin-auth/gate.test.ts` states that in a test.
 */
export type AdminGateResult =
  | { readonly outcome: 'ALLOW'; readonly adminUserId: string }
  | {
      readonly outcome: 'DENY';
      readonly reason: 'NOT_ALLOWLISTED' | 'NO_ADMIN_USER' | 'INACTIVE_ADMIN_USER';
    };

export function evaluateAdminGate(input: AdminGateInput): AdminGateResult {
  // Gate 1 — the env allowlist. Checked first because it is the cheaper, deploy-time truth,
  // and because a `sub` we have never heard of should never reach a row lookup's semantics.
  if (!isAllowlisted(input.sub, input.allowlist)) {
    return { outcome: 'DENY', reason: 'NOT_ALLOWLISTED' };
  }

  // Gate 2 — the AdminUser row. Being on the allowlist grants NOTHING on its own: an admin is
  // created by a human inserting a row by hand, never by signing in (phase 30b §3).
  if (input.adminUser === null) {
    return { outcome: 'DENY', reason: 'NO_ADMIN_USER' };
  }
  if (!input.adminUser.isActive) {
    return { outcome: 'DENY', reason: 'INACTIVE_ADMIN_USER' };
  }

  return { outcome: 'ALLOW', adminUserId: input.adminUser.id };
}
