/**
 * lib/enquiry/copy — the contact form's honest failure copy (phase 14f §2A/§2C).
 *
 * ONE home for it, shared by the form and by `POST /api/enquiry`, so the two transports can
 * never tell a visitor two different stories about the same refusal. §2A fixes the rate-limit
 * and the "open too long" sentences verbatim; the rest are in the same plain first-person voice
 * and follow canon §8's rule: say WHAT HAPPENED and WHAT TO DO. Never "an error occurred",
 * never a stack trace, never a code.
 *
 * Every one of these is reachable, and every one of them leaves the typed message in the
 * textarea (`AC-CONT-03`). None of them accuses the visitor of anything.
 */

/**
 * The rate-limit refusal. Phase 49B §2.2 aligns this on the ONE verbatim line PRD §19.11.1 names —
 * "Too many tries. Give it a minute." — so the CSP-report route, the enquiry 429 and every guarded
 * write tell a rate-limited visitor the SAME story. The contact form still surrounds it with the
 * actionable "your message is still in the box… or write to me directly" copy, so the helpful 14f
 * guidance survives; only the headline line moved onto the canonical wording. (Phase 14f had chosen
 * a longer contact-specific sentence; reconciled to §19.11.1's exact line here, flagged in the 49B
 * report.)
 */
export { RATE_LIMITED_MESSAGE } from '../rate-limit-message';

/** §2A, verbatim. A stale tab is not an attack, and the copy never suggests it was. */
export const TOKEN_EXPIRED_MESSAGE =
  'That form was open too long to be safe. Please send it again — your message is still in the box.';

/** A forged, edited or foreign token. Unreachable for an honest visitor; still honest copy. */
export const TOKEN_INVALID_MESSAGE =
  "Something about that form didn't come through safely. Please send it again — your message is still in the box.";

/** Redis AND Postgres are down. We REFUSE rather than wave a write through — and we say so. */
export const UNAVAILABLE_MESSAGE =
  "I can't take messages this minute — something on my side is down. Please try again shortly, or email me directly.";

/** The catch-all for a field that failed the schema and carries no better message of its own. */
export const INVALID_MESSAGE = "Something in the form wasn't quite right — have a look below.";
