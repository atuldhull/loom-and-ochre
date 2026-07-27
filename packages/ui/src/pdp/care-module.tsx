import { MobileAccordion } from './pdp-disclosures';

/**
 * "Living with it" — the care module (phase 10a §2.4; PRD §7.14 / §3.1.3 FR-PDP-020).
 * The sentences come from core/catalog/care-copy.ts's CLOSED map (resolved at the call
 * site, where the dev/test-throws posture lives); the ritual paragraph is the Product's
 * own free prose. Mobile: a real `<button aria-expanded>` accordion, collapsed by
 * default; desktop shows the content plainly (§7.14 Mobile row).
 *
 * No care sentences AND no ritual ⇒ the block is ABSENT — it never prints "No care
 * instructions" (§7.14's empty state). The under-3 safety line is NOT here: it lives in
 * the buy box, once (phase 10a §2.1), and the withdrawn under-3 care Tag is deliberately
 * absent from the care map (TSG-03 — its slug appears in no render path, comments
 * included; AC 4 greps for it).
 */
export function CareModule({
  sentences,
  ritual,
}: {
  readonly sentences: readonly string[];
  readonly ritual: string | null;
}) {
  const ritualText = ritual === null || ritual.trim() === '' ? null : ritual.trim();
  if (sentences.length === 0 && ritualText === null) return null;
  return (
    <section className="ui-care" data-testid="care-module">
      <MobileAccordion heading="Living with it">
        {sentences.length > 0 && (
          <ul className="ui-care__list m-0 text-body-m text-ink-secondary">
            {sentences.map((sentence) => (
              <li key={sentence}>{sentence}</li>
            ))}
          </ul>
        )}
        {ritualText !== null && <p className="m-0 text-body-m text-ink-primary">{ritualText}</p>}
      </MobileAccordion>
    </section>
  );
}
