/**
 * core/spam/challenge — the challenge SEAM, defined and deliberately EMPTY (phase 14e §2D).
 *
 * THE CONFLICT, AND HOW IT IS RESOLVED (flagged to the Lead PM in the 14e report):
 *   - PRD §19.11.2 names **Cloudflare Turnstile** for the contact form.
 *   - FLOW-12.7 requires the public origin's script inventory (PCI 6.4.3) to be **unchanged**
 *     by this flow, and FLOW-12's own note calls a third-party CAPTCHA "not worth that cost".
 *   - §5.1.24 says, flatly: **"No CAPTCHA (WCAG 3.3.8)."**
 *   - `_context.md` §6.7 bans third-party script; phase 14's scope is explicitly non-CAPTCHA.
 * Three authorities against one, and the two that speak about the CUSTOMER (§5.1.24, FLOW-12.7)
 * are the ones that bind. **We ship no third-party challenge.** The seam exists so a
 * privacy-preserving challenge can be dropped in later WITHOUT touching the action.
 *
 * `NoopChallenge` is the ONLY implementation in this repository, and there is no Turnstile,
 * hCaptcha or reCAPTCHA anywhere in the tree (proven by
 * `tests/lint/no-third-party-challenge.test.ts`). WCAG 2.2 3.3.8 is satisfied by there being no
 * test at all — nothing visual, nothing cognitive, nothing to solve.
 */

/** What a future challenge would be told about the attempt. Never the message body, never PII. */
export type ChallengeSignals = {
  readonly formId: string;
  /** The trusted-hop IP, or `null` when the platform gave us none. */
  readonly ip: string | null;
};

export type ChallengeVerdict =
  | { readonly ok: true; readonly challenged: boolean }
  | { readonly ok: false; readonly challenged: true; readonly reason: string };

export interface ChallengePort {
  /** For the audit record: which challenge (if any) passed judgement. */
  readonly name: string;
  /**
   * `token` is whatever the (absent) client widget produced — `null` today, always. An
   * implementation MUST NOT throw: a dead challenge provider is not a reason to lose a
   * customer's message (canon §13.9), so it resolves to a verdict either way.
   */
  verify(token: string | null, signals: ChallengeSignals): Promise<ChallengeVerdict>;
}

/**
 * The empty seam. It challenges nobody, asks nothing, loads nothing, and always allows —
 * which is exactly the v1 behaviour §5.1.24 and FLOW-12.7 require. `challenged: false` is the
 * honest record: no test was administered.
 */
export const NoopChallenge: ChallengePort = {
  name: 'noop',
  verify: () => Promise.resolve({ ok: true, challenged: false }),
};
