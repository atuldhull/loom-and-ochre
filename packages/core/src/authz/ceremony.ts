import type { AdminFactors } from './factors';
import type { GuardedActionClass } from './guarded-actions';

/**
 * core/authz/ceremony — the four transitions a WebAuthn ceremony makes to `Session.factorsJson`,
 * written once, as PURE FUNCTIONS (phase 31c §2.2).
 *
 * They live here rather than in the actions because each one is a security rule stated as a
 * value, and a rule stated as a value can be tested without a database:
 *
 *   - a challenge is minted SERVER-SIDE, is SINGLE-USE and expires in 120 s;
 *   - a successful registration or assertion lifts `passkey`;
 *   - a sign-in assertion writes **no** `stepUpAt` entry (`SEC-231`, and PRD §5.2.1's flow
 *     diagram is wrong about this — see `withStepUp` below);
 *   - `admin.stepUp(actionClass)` writes **exactly one** entry.
 *
 * No clock of their own: `now` is a parameter, exactly as it is for `evaluateAdminAction`.
 */

/**
 * 120 seconds (§2.1). Long enough for a phone to wake up, ask for a fingerprint and answer;
 * short enough that a challenge captured off a screen is worthless by the time it is typed.
 */
export const WEBAUTHN_CHALLENGE_TTL_MS = 120_000;

/**
 * Store the challenge WE minted. It replaces any previous one, so starting a second ceremony
 * abandons the first — there is never more than one live challenge per session.
 *
 * **The challenge is never read from the client and never logged** (§4.4). It is a nonce: it
 * authorises nothing on its own, but a challenge an attacker can choose is a challenge an
 * attacker can replay a captured assertion against.
 */
export function withPendingChallenge(
  factors: AdminFactors,
  challenge: string,
  now: Date,
): AdminFactors {
  return {
    ...factors,
    pendingChallenge: challenge,
    pendingChallengeExpiresAt: new Date(now.getTime() + WEBAUTHN_CHALLENGE_TTL_MS).toISOString(),
  };
}

/** `factorsJson` with no challenge in it at all — the shape every verify path writes back. */
export function withoutPendingChallenge(factors: AdminFactors): AdminFactors {
  // Rebuilt field by field rather than destructured-and-spread, because `exactOptionalPropertyTypes`
  // makes "absent" and "present but undefined" different things and only the first is what
  // `AdminFactors` declares — and Zod REJECTS a `factorsJson` carrying a key it does not know.
  return { google: factors.google, passkey: factors.passkey, stepUpAt: factors.stepUpAt };
}

/**
 * SINGLE USE, STRUCTURALLY. It returns the challenge (or `null` when there is none, or it has
 * expired) **together with the factors that no longer carry it** — so a caller that verifies an
 * assertion cannot forget to clear it, and a replay of the same challenge finds nothing to match
 * against. The clearing happens on the FAILING path too, deliberately: a challenge that survived
 * a failed attempt would be a challenge an attacker could keep guessing against.
 *
 * `now >= expiresAt` is expired. An unparseable expiry is expired, because a challenge whose
 * clock we cannot read is a challenge we cannot bound.
 */
export function takePendingChallenge(
  factors: AdminFactors,
  now: Date,
): { readonly challenge: string | null; readonly factors: AdminFactors } {
  const cleared = withoutPendingChallenge(factors);

  const { pendingChallenge, pendingChallengeExpiresAt } = factors;
  if (pendingChallenge === undefined || pendingChallengeExpiresAt === undefined) {
    return { challenge: null, factors: cleared };
  }

  const expiresAtMs = Date.parse(pendingChallengeExpiresAt);
  if (Number.isNaN(expiresAtMs)) return { challenge: null, factors: cleared };
  if (now.getTime() >= expiresAtMs) return { challenge: null, factors: cleared };

  return { challenge: pendingChallenge, factors: cleared };
}

/**
 * The passkey factor, lifted.
 *
 * **`admin.registerPasskey` sets this as well as `admin.assertPasskey`** (§2.2), and that is not
 * a shortcut: the registration ceremony is `userVerification: 'required'`, so it proves
 * possession of the device and of the human at least as strongly as an assertion does. Without
 * it, setup DEADLOCKS — a bootstrap session could enrol passkey #1 and then be refused
 * `admin.generateRecoveryCodes` for having no passkey factor, forever.
 *
 * It writes NO `stepUpAt` entry. Nothing about lifting the second factor is a step-up.
 */
export function withPasskeyFactor(factors: AdminFactors): AdminFactors {
  return { ...factors, passkey: true };
}

/**
 * **EXACTLY ONE CLASS. Never two, never all nine** (§2.2).
 *
 * PRD §5.2.1's flow diagram says `factors.stepUpAt = now` on sign-in. It was written when
 * `stepUpAt` was a single global instant, and taken literally it would hand a fresh sign-in
 * fifteen minutes of unguarded refunds. `SEC-231` is the later and stricter rule — a fresh
 * assertion is required before every guarded action *"regardless of how recently she signed
 * in"* — so the sign-in assertion never calls this function, and `admin.stepUp(actionClass)` is
 * the only thing that does.
 */
export function withStepUp(
  factors: AdminFactors,
  actionClass: GuardedActionClass,
  now: Date,
): AdminFactors {
  return {
    ...factors,
    stepUpAt: { ...factors.stepUpAt, [actionClass]: now.toISOString() },
  };
}
