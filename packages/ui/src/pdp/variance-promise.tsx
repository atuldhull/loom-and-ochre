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

/** The short promise above the Enquire button (rewritten for original paintings). */
export function varianceLine(returnWindowDays: number): string {
  return (
    `A hand-painted original — the photographs are of this exact painting. ` +
    `${String(returnWindowDays)}-day returns if it isn't right.`
  );
}

export const HANDMADE_MEANING_HEADING = 'What handmade means here';

/** The expanded "What handmade means here" copy. `{n}` marks the interpolated return window. */
export const HANDMADE_MEANING_COPY: readonly string[] = [
  'Every painting is painted by hand, one at a time. The painting you see is the painting you ' +
    'get: the photographs are of this exact piece, not a sample of it.',
  'Look closely and you will find the marks of a hand — a line that wavers, a dot a little ' +
    'larger than its neighbour, colour that sits thicker in one place. Those are not faults; ' +
    'they are what makes it an original.',
  'Screens differ, so the colours may look a little warmer or cooler on yours. The size and ' +
    'the materials are exactly as stated. If you want to be sure, ask me for an extra photo in ' +
    'daylight before you buy.',
  "And if it still isn't right when you open the box, send it back within {n} days for a " +
    'full refund. I pay the return postage if it arrived damaged.',
  'The one exception is work made only for you: commissions cannot be returned. I tell you ' +
    'that before you pay, and I show you the work in progress so that we both know what is coming.',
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
