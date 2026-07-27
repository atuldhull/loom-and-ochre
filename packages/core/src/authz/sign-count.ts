/**
 * core/authz/sign-count — the cloned-authenticator rule (phase 31c §2.1; `SEC-215`).
 *
 * WebAuthn authenticators may keep a monotonically increasing signature counter. If the counter
 * an authenticator presents is **not greater** than the one we last stored, either the same
 * assertion is being replayed or a second copy of the private key exists somewhere. Both are
 * treated the same way by 31c: reject the assertion, revoke the session, write an `AlertEvent`.
 *
 * **A stored counter of 0 means "this authenticator does not count".** Most platform passkeys
 * (iCloud Keychain, Google Password Manager, Windows Hello) always report 0, because a
 * multi-device credential genuinely cannot keep one counter in sync. `0 → 0` is therefore
 * NORMAL and must not lock the owner out of her own Console — which is the single most likely
 * way to get this rule wrong.
 *
 * Pure, framework-free, no clock: this is a comparison of two integers, and it is written down
 * once so that the adapter, the action and the spec cannot each have their own version of it.
 */

/**
 * `true` when `presented` is evidence of a clone or a replay.
 *
 * | stored | presented | verdict |
 * |---|---|---|
 * | 0 | 0 | fine — the authenticator does not count |
 * | 0 | 7 | fine — it started counting |
 * | 5 | 7 | fine — it counted up |
 * | 7 | 7 | **regression** — it did not move |
 * | 7 | 5 | **regression** — it went backwards |
 */
export function isSignCountRegression(stored: number, presented: number): boolean {
  // The zero case first, and stated in its own line rather than folded into the comparison:
  // whoever reads this at 11pm has to be able to see immediately that a non-counting
  // authenticator is allowed.
  if (stored === 0) return false;

  return presented <= stored;
}
