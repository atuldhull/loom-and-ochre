import { isNotSuitableUnder3, UNDER_3_WARNING_LONG } from './toy-safety';

/**
 * core/catalog/safety — the FACTS-ONLY view of the under-3 child-safety warning for the surfaces
 * that carry no Tag list (the §7.12.2 materials-table age row and the JSON-LD `isFamilyFriendly`).
 * It delegates to `core/catalog/toy-safety.ts::isNotSuitableUnder3` — THE single derivation
 * (phase 35b §2.2) — so there are never two sources of truth for a child-safety decision, the
 * single worst outcome available (phase 10a §2.1).
 *
 * DIRECTION (phase 35b): the warning holds when `ageSuitabilityMonths >= 36` (not under three) OR
 * a loose-parts declaration is on file. Phase 10a shipped the inverse (`< 36`) — a faithful
 * transcription of canon §4.5 TSG-03's formula, which predates 35a's field rename; the current
 * PRD §6.10.2 (plastic-eyes-refused-below-36) and 35a's "36 = not under 3" note both require the
 * `>= 36` direction, so `isNotSuitableUnder3` corrects it here. See toy-safety.ts.
 *
 * The inputs are the two PRD-named toy-safety facts. Phase 35a moved them off `Product` onto the
 * 1:1 `ProductToySafety` table under their PRD names (`ageSuitabilityMonths` /
 * `hasLoosePartsDeclaration`). Both are nullable in the read model: a Product with no
 * `ProductToySafety` row surfaces both as null.
 */

export type ToySafetyFacts = {
  readonly ageSuitabilityMonths: number | null; // PRD §6.10.2 — min age in months suitable FROM
  readonly hasLoosePartsDeclaration: boolean | null; // PRD §6.10.2 (null when no ProductToySafety row)
};

export function requiresUnderThreeWarning(f: ToySafetyFacts): boolean {
  // The facts-only form: no Tag list reaches this surface, so pass an empty one. The single
  // derivation lives in toy-safety.ts; this function never re-implements the rule (phase 35b §2.2).
  return isNotSuitableUnder3(
    {
      ageSuitabilityMonths: f.ageSuitabilityMonths,
      hasLoosePartsDeclaration: f.hasLoosePartsDeclaration === true,
    },
    [],
  );
}

/**
 * TSG-02 (the publish gate that makes the facts mandatory for `toys` leaves) is phase 35's,
 * so a toys-leaf Product can reach a render path with BOTH facts null. That is a data
 * error, not a safe product: render no warning (there are no facts to justify one) and
 * report `TOY_SAFETY_FACTS_MISSING` — never fall back to a Tag, never default either way.
 */
export function toySafetyFactsAreMissing(f: ToySafetyFacts): boolean {
  return f.ageSuitabilityMonths === null && f.hasLoosePartsDeclaration === null;
}

/** The event name the missing-facts report carries (phase 10a §2.1 — one line, Sentry). */
export const TOY_SAFETY_FACTS_MISSING = 'TOY_SAFETY_FACTS_MISSING';

/**
 * §12.4.2's long PDP line. Re-exported from `toy-safety.ts` so the sentence has exactly ONE
 * literal in the repository (phase 35b §2.2); this alias keeps phase-10a's importers working.
 */
export const UNDER_THREE_SAFETY_LINE = UNDER_3_WARNING_LONG;

export const AGE_ROW_WARNING = 'Not suitable under 3 years — small parts'; // §7.12.2 table row
export const AGE_ROW_SAFE = 'Suitable from birth'; // §7.12.2 table row
