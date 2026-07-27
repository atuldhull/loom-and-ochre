import { ImageFrame } from '../media/image-frame';

/**
 * Made-by — the artisan card (phase 10a §2.2; PRD §7.15 / §12.2.2 FR-PDP-604 / §3.1.3
 * FR-PDP-010). Portrait (a REAL photograph, human alt text, 96×96, `radius.none`), name,
 * town, years practising, her one sentence, and the two links. Desktop: right column
 * under the buy box; mobile: directly under the buy box (§12.2.2 — the §7.10 trust strip
 * does not exist yet).
 *
 * Never on this card (§7.15, NN-10): a "Group of 30" badge, a follower count, a rating,
 * a "verified maker" seal, or stock "artisan hands" imagery.
 *
 * `/studio` is phase 14's route and 404s until then — the permanent URL, kept. The
 * second link stays `/shop` ([BLOCKED: OQ-11] — canon assumes one artisan; no
 * `/makers/{slug}`, no `makerId`). The caller renders NOTHING when the card is null
 * (any artisan Setting missing — phase 10a §2.2).
 */
export type MakerPortrait = {
  readonly src: string;
  readonly srcSet?: string | undefined;
  readonly alt: string;
};

/** The portrait's declared box (§7.15): 96 × 96, radius.none, reserved by the frame (15e). */
const PORTRAIT_SIZE = 96;

export function MakerModule({
  name,
  town,
  yearsPractising,
  oneLine,
  portrait,
}: {
  readonly name: string;
  readonly town: string;
  readonly yearsPractising: number;
  readonly oneLine: string;
  /** `null` when there is no portrait to deliver yet — the motif holds the box (15e). */
  readonly portrait: MakerPortrait | null;
}) {
  return (
    <section className="ui-maker" data-testid="maker-module" aria-labelledby="maker-heading">
      {/* Phase 15e: the ONE image component. The square is reserved by the frame, so a missing
          portrait leaves the card's layout untouched — motif, never a broken icon. */}
      <ImageFrame
        source={
          portrait === null ? null : { ...portrait, width: PORTRAIT_SIZE, height: PORTRAIT_SIZE }
        }
        seed={name}
        ratio="1 / 1"
        frameClassName="ui-maker__portrait"
        loading="lazy"
        decoding="async"
      />
      <div className="ui-maker__text">
        <h2 id="maker-heading" className="m-0 text-heading-s">
          {name}
        </h2>
        <p className="m-0 text-body-s text-ink-secondary">{town}</p>
        <p className="m-0 text-body-s text-ink-secondary">
          Making for {String(yearsPractising)} years
        </p>
        <p className="ui-maker__one-line m-0 text-body-m text-ink-primary">{oneLine}</p>
        <p className="m-0 text-body-s">
          <a className="ui-link ui-link--inline" href="/studio">
            Read her story {'→'}
          </a>
        </p>
        <p className="m-0 text-body-s">
          <a className="ui-link ui-link--inline" href="/shop">
            Everything {name} has made {'→'}
          </a>
        </p>
      </div>
    </section>
  );
}
