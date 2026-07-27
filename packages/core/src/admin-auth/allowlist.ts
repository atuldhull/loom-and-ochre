import { DomainError } from '../errors';

/**
 * core/admin-auth/allowlist — gate 1 of D5 (phase 30b §2.1; PRD §24.5.1 SEC-210 … SEC-212).
 *
 * The allowlist is a list of **Google `sub` ids** and nothing else. `SEC-211` forbids a domain
 * check absolutely: "any @ourdomain.com account" is not an allowlist, it is a Google Workspace
 * admin's mistake away from being the whole internet. A `sub` is an opaque, immutable string
 * minted by Google; we compare it WHOLE, case-sensitively, and we never look at an email.
 *
 * `SEC-212`: the list is a deploy-time env value. There is no UI for it, in this phase or any
 * other, and it is never written to a database row where a compromised console could edit it.
 *
 * Framework-free (canon §3): no Next, no React, no Drizzle, no Node crypto import, no env read.
 * The caller hands us the parsed list; this module never goes looking for one.
 */

/** The allowlist parsed to nothing. Booting with no allowlist is a configuration failure. */
export class EmptyAdminAllowlistError extends DomainError {
  constructor() {
    super(
      'ADMIN_ALLOWLIST_EMPTY',
      'ADMIN_GOOGLE_SUBJECT_ALLOWLIST parsed to an empty list. An admin origin with no ' +
        'allowlisted Google subject id cannot admit anyone, and an empty list is far more ' +
        'likely to be a broken deploy than an intention.',
    );
  }
}

/**
 * `"111,222 , 333"` → `['111', '222', '333']`.
 *
 * Trims each entry and drops empties (a trailing comma is a typo, not an entry). It does NOT
 * lowercase, does NOT strip an `@`, does NOT expand a wildcard and does NOT de-duplicate into
 * some normalised form — a `sub` is opaque, so any "helpful" rewriting here would be a silent
 * change to who can sign in. Throws when nothing survives (`EmptyAdminAllowlistError`).
 */
export function parseAllowlist(raw: string): readonly string[] {
  const entries = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  if (entries.length === 0) throw new EmptyAdminAllowlistError();
  return Object.freeze(entries);
}

/**
 * 1 when the two strings are equal, 0 when they are not — WITHOUT short-circuiting.
 *
 * A length difference must not return early either: it is folded into the same accumulator, and
 * the loop always runs to the longer of the two. `charCodeAt` past the end is `NaN`, and
 * `NaN || 0` is `0` — the same trick `core/spam/form-token.ts#timingSafeEqual` uses. That twin
 * is deliberately NOT imported: the auth gate must not acquire a dependency on the storefront's
 * spam module, and canon §10 prefers duplication to the wrong abstraction on this path.
 */
function equalsWithoutShortCircuit(a: string, b: string): number {
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (a.charCodeAt(index) || 0) ^ (b.charCodeAt(index) || 0);
  }
  return difference === 0 ? 1 : 0;
}

/**
 * Is this `sub` on the list? EXACT match, every entry compared.
 *
 * No `Array.includes`, no `some`, no early `return` inside the loop: the answer is accumulated
 * with `|=` over the WHOLE list, so the work done — and the time taken — does not depend on
 * where in the list the match sits or whether there is one at all. A prefix, a suffix, an
 * email, a domain and an empty string are all denied, because none of them IS the `sub`.
 */
export function isAllowlisted(sub: string, allowlist: readonly string[]): boolean {
  let matched = 0;
  for (const entry of allowlist) {
    matched |= equalsWithoutShortCircuit(sub, entry);
  }
  // An empty `sub` is never anybody: it is what an OIDC claim that failed to parse looks like,
  // and a hand-built list containing an empty entry must not turn that into an ALLOW.
  return matched === 1 && sub.length > 0;
}
