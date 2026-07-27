/**
 * The full returns module (phase 10a §2.5; PRD §7.19 / §3.1.3 FR-PDP-006). Every day
 * count interpolates from `Setting.returnWindowDays` — never a hard-coded 14. The
 * headline, body, who-pays rule, the Seconds line, the how line and the full-policy link
 * are §7.19's rows; the final-sale exception renders in `color.ink.primary`, never
 * greyed, whenever it applies. `/pages/returns` is phase 12's route and 404s until then —
 * expected, not built here.
 */

export function returnsHeadline(returnWindowDays: number): string {
  return `${String(returnWindowDays)} days, no questions asked.`;
}

export function returnsBody(returnWindowDays: number): string {
  return (
    `If it doesn't fit your space, or it isn't what you expected, send it back within ` +
    `${String(returnWindowDays)} days of delivery and I refund you in full. I pay the return ` +
    `shipping if it arrived damaged or wasn't as described; you pay it if you changed your mind.`
  );
}

/** §7.19's Seconds row, verbatim (em dash U+2014). */
export const RETURNS_SECONDS_LINE =
  'A second is sold as-is and is final sale — the flaw is photographed above, and it is why ' +
  'the price is what it is.';

/** §7.19's How row, verbatim. */
export const RETURNS_HOW_LINE =
  'Open a return from your account, or from the link in your confirmation email. ' +
  "You don't need an account.";

/** §7.19's exception row — rendered only when a final-sale condition applies. */
export const RETURNS_FINAL_SALE_LINE = 'Commissions and personalised pieces are final sale.';

export function ReturnsModule({
  returnWindowDays,
  showFinalSaleException,
}: {
  readonly returnWindowDays: number;
  /**
   * §7.19: the exception renders whenever it applies — `isPersonalisable` with a value
   * entered, and every Commission surface. Personalisation inputs are [BLOCKED: OQ-12],
   * so today the caller passes `isPersonalisable` alone ([ASSUMPTION], flagged).
   */
  readonly showFinalSaleException: boolean;
}) {
  return (
    <section className="ui-returns" data-testid="returns-module" aria-labelledby="returns-heading">
      <h2 id="returns-heading" className="m-0 font-display text-heading-m">
        {returnsHeadline(returnWindowDays)}
      </h2>
      <p className="m-0 text-body-m text-ink-secondary">{returnsBody(returnWindowDays)}</p>
      {showFinalSaleException && (
        <p className="m-0 text-body-m text-ink-primary">{RETURNS_FINAL_SALE_LINE}</p>
      )}
      <p className="m-0 text-body-s text-ink-secondary">{RETURNS_SECONDS_LINE}</p>
      <p className="m-0 text-body-s text-ink-secondary">{RETURNS_HOW_LINE}</p>
      <p className="m-0 text-body-s">
        <a className="ui-link ui-link--inline" href="/pages/returns">
          The full policy {'→'}
        </a>
      </p>
    </section>
  );
}
