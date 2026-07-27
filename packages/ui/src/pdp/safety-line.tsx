import { UNDER_THREE_SAFETY_LINE } from '@repo/core';

/**
 * The derived under-3 child-safety line (phase 10a §2.1; canon §4.5 TSG-03/TSG-04, PRD
 * §12.4.2). Rendered EXACTLY ONCE, in the buy box, in document order before the primary
 * CTA — never in an accordion, never dismissible, and in `color.status.warning`, never
 * `color.status.danger` (danger is banned for scarcity and safety alike, NN-02).
 *
 * The caller decides WHETHER it renders — from `isNotSuitableUnder3` in
 * core/catalog/toy-safety.ts (phase 35b, the ONE derivation). §7.14 places this line in
 * the care module instead; FR-PDP-020's above-the-fold AC is not reachable from there, so
 * the buy box wins and the care module does not repeat it (flagged in the 10a report).
 */
export function SafetyLine() {
  return (
    <p className="ui-safety-line m-0 text-body-m" data-testid="under-three-safety-line">
      {UNDER_THREE_SAFETY_LINE}
    </p>
  );
}
