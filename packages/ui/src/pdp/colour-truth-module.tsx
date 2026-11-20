/**
 * Colour truth (phase 10a §2.3; PRD §7.12 / §3.1.3 FR-PDP-008). The `dominantHex` swatch
 * from the HERO Media, the `colour-family` Tag labels, the §12.4.2 painting line VERBATIM,
 * and the one exported disclaimer that names all three real causes — screen calibration,
 * dye lots, raking light (the PRD supplies no such sentence; invented, ≤40 words, first
 * person, flagged as an [ASSUMPTION] in the 10a report — as is the module heading).
 *
 * The swatch's inline background is Media DATA, not a styled component colour (the 06c/8b
 * recorded decision) — the §5 no-hard-coded-hex rule governs components, not data.
 */

/** §12.4.2's extra line for paintings, verbatim (em dash U+2014). */
export const PAINTING_COLOUR_LINE =
  'Screens differ, and so do dye lots. If the colour has to be exactly right, ask me for a ' +
  "photograph in daylight before you buy — I'll send one the same day.";

/** FR-PDP-008's three named causes, in one honest first-person sentence pair (30 words). */
export const COLOUR_TRUTH_DISCLAIMER =
  "Your screen's calibration, my dye lots, and raking light across the paper all shift what " +
  'you see. I photograph honestly, but if a shade matters, ask me before you buy.';

export function ColourTruthModule({
  swatchHex,
  colourFamilies,
}: {
  /** `Media.dominantHex` from the HERO shot — null renders no swatch, never a grey lie. */
  readonly swatchHex: string | null;
  /** The Product's `colour-family` Tag labels, in tag order. */
  readonly colourFamilies: readonly string[];
}) {
  return (
    <section
      className="ui-colour-truth"
      data-testid="colour-truth-module"
      aria-labelledby="colour-truth-heading"
    >
      <h2 id="colour-truth-heading" className="m-0 font-display text-heading-m">
        The colour, honestly
      </h2>
      {(swatchHex !== null || colourFamilies.length > 0) && (
        <p className="ui-colour-truth__family m-0 text-body-m text-ink-primary">
          {swatchHex !== null && (
            // Media DATA (the analysed dominant colour). An SVG `fill` attribute, not an inline
            // style, because the public CSP drops inline style attributes.
            <svg className="ui-colour-truth__swatch" viewBox="0 0 24 24" aria-hidden="true">
              <rect width="24" height="24" fill={swatchHex} />
            </svg>
          )}
          {colourFamilies.length > 0 && <span>{colourFamilies.join(', ')}</span>}
        </p>
      )}
      <p className="m-0 text-body-m text-ink-secondary" data-testid="painting-colour-line">
        {PAINTING_COLOUR_LINE}
      </p>
      <p className="m-0 text-body-s text-ink-secondary">{COLOUR_TRUTH_DISCLAIMER}</p>
    </section>
  );
}
