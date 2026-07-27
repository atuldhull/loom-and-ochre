/**
 * core/catalog/toy-safety — THE single derivation of the under-3 child-safety warning, and the
 * ONLY home of its two sentences (phase 35b §2.2; PRD §6.10.2, §7.12.2, §12.4.2, FR-PDP-018;
 * canon §4.5 TSG-03/TSG-04, DM-14). Pure and framework-free: nothing here imports React, Next,
 * an HTTP type or an ORM type, and it is imported by BOTH the storefront and the admin bundle
 * (standing brief §7 — zero admin code in the public bundle; this module belongs to neither side).
 *
 * DIRECTION — read this before you touch the boolean. `ageSuitabilityMonths` is the minimum age
 * the toy is suitable FROM, in months. `36` means "from three years", which means NOT suitable
 * for a child under three, which means the warning MUST show. This is the direction 35a locked
 * ("36 = not under 3") and the direction PRD §6.10.2 depends on ("safety-plastic eyes are refused
 * on any Product with `ageSuitabilityMonths < 36`" — plastic eyes are a small-parts hazard, so
 * `>= 36` is the not-under-3 bucket). DO NOT invert it: an 18-month toy with no small parts is
 * suitable under three and shows NO warning.
 */

/** The withdrawn care Tag key (`type:value`). It is ONE input to the warning, never the only one. */
export const UNDER_3_CARE_TAG = 'care:not-suitable-under-3';

export type ToySafety = {
  /** PRD §6.10.2 — min age suitable FROM, in months; 36 ⇒ not suitable under three. */
  readonly ageSuitabilityMonths: number | null;
  readonly hasLoosePartsDeclaration: boolean;
};

/**
 * Is this Product NOT suitable for a child under three? The warning is DERIVED — it renders with
 * no Tag set at all — and fail-safe: the Tag can only ADD a warning, never remove one, so a
 * warranted warning can never be un-ticked, hidden or merchandised away (TSG-03's intent).
 *
 * True when EITHER a loose-parts declaration is on file, OR the toy is graded from 36 months or
 * older (`>= 36` — see the DIRECTION note above), OR the `care:not-suitable-under-3` Tag is set.
 */
export function isNotSuitableUnder3(t: ToySafety, careTags: readonly string[]): boolean {
  return (
    t.hasLoosePartsDeclaration === true ||
    (t.ageSuitabilityMonths !== null && t.ageSuitabilityMonths >= 36) ||
    careTags.includes(UNDER_3_CARE_TAG)
  );
}

/** PDP (long) — §12.4.2, verbatim. The ONLY copy of this sentence in the repository. */
export const UNDER_3_WARNING_LONG =
  'Not suitable for children under three. It has small parts and it is not a machine-made toy.';

/** Cart line, checkout review and packing slip (short) — PRD §7 cart-review row, verbatim. */
export const UNDER_3_WARNING_SHORT = 'Not suitable for children under 3 — small parts.';
