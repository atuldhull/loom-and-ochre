import { InlineDisclosure } from './pdp-disclosures';

/**
 * The Imperfection & Variance Promise, short form (phase 10a §2.5; PRD §12.4.2 /
 * FR-PDP-606 — a MUST no other phase builds). Rendered ABOVE Add to cart in document
 * order, `type.body.s`, `ink.secondary`; the `[What handmade means here]` disclosure is a
 * real `<button aria-expanded>` that expands the §12.4.1 locked copy IN PLACE — never a
 * modal, never a link to another page.
 *
 * `{n}` interpolates from `Setting.returnWindowDays` (FR-PDP-006 — never a literal 14).
 * The §12.4.1 paragraph that names the window interpolates the SAME value ([ASSUMPTION],
 * flagged: the locked copy says "within 14 days"; a promise pinned at 14 while the Setting
 * says 21 would be the dishonest reading of "locked").
 *
 * Out of scope, deliberately (phase 10a §2.5): `Setting.variancePromiseVersion` and the
 * `Order.variancePolicyVersion` snapshot (FR-PDP-607) — checkout's.
 */

/** §12.4.2, verbatim but for the interpolated day count (em dash U+2014). */
export function varianceLine(returnWindowDays: number): string {
  return (
    `Made by hand, so no two are the same — expect a close sibling of the photograph, ` +
    `not an identical twin. ${String(returnWindowDays)}-day returns if it isn't right.`
  );
}

export const HANDMADE_MEANING_HEADING = 'What handmade means here';

/**
 * §12.4.1, the exact copy, locked — one exported constant. `{n}` marks the interpolated
 * return window; the markdown emphasis of the source renders as plain prose here.
 */
export const HANDMADE_MEANING_COPY: readonly string[] = [
  'Wool is dyed in small lots. Paint moves differently on a Tuesday than it did on a Monday. ' +
    'So the piece that arrives will be a close sibling of the one you saw — not an identical twin.',
  'You may find a slub in the yarn. A knot where two lengths were joined. A brushstroke that ' +
    'sits a little proud of the rest. A stitch that leans. Those are not faults I missed. They ' +
    'are the record of a hand, and I photograph them on purpose — look for the shot ' +
    "captioned the maker's mark.",
  'What I do promise: the colour family, the dimensions and the materials are exactly as ' +
    'stated. The photographs are of the actual piece, taken in daylight, unfiltered, on the day ' +
    'it was finished. Nothing on this site is a stock photograph, and nothing on this site was ' +
    'made by a machine that has never touched wool.',
  "And if it still isn't right when you open the box — if the ochre is not your " +
    'ochre, if it is smaller than the wall wanted — send it back within {n} days and I ' +
    'will refund you in full. No questions, no restocking fee, and I will pay the return ' +
    'postage if it arrived damaged.',
  'The one exception is work made only for you: commissions and personalised pieces cannot be ' +
    'returned. I tell you that before you pay, and I show you proofs before I finish, so that ' +
    'we both know what is coming.',
];

export function handmadeMeaningParagraphs(returnWindowDays: number): readonly string[] {
  return HANDMADE_MEANING_COPY.map((paragraph) =>
    paragraph.replace('{n}', String(returnWindowDays)),
  );
}

export function VariancePromise({ returnWindowDays }: { readonly returnWindowDays: number }) {
  return (
    <InlineDisclosure
      line={varianceLine(returnWindowDays)}
      label={HANDMADE_MEANING_HEADING}
      className="ui-variance"
      lineTestId="variance-line"
    >
      {/* The §12.4.1 copy, server-rendered — it rides the HTML, not the JS chunk. */}
      <h3 className="m-0 font-display text-heading-m">{HANDMADE_MEANING_HEADING}</h3>
      {handmadeMeaningParagraphs(returnWindowDays).map((paragraph) => (
        <p key={paragraph.slice(0, 24)} className="m-0 text-body-s text-ink-secondary">
          {paragraph}
        </p>
      ))}
    </InlineDisclosure>
  );
}
