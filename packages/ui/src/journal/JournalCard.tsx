import { cn } from '../cn';
import { ImageFrame } from '../media/image-frame';

/**
 * JournalCard — the editorial teaser card (phase 13c §2.2; PRD §5.1.1 module 9, FR-HOME-004).
 *
 * It lives in the design system, not under the homepage's `_home/`, because phase 14 reuses it
 * verbatim on `/journal` (see `phase-14d`'s inherited-files list) — one card, imported from
 * `@repo/ui`, never a second fork. The whole card is ONE `<a>` to the post; the post title is its
 * accessible name (`aria-labelledby`), so a list of cards reads as a list of titles.
 *
 * It shows: the hero image, the REAL published date (`dateLabel`, formatted upstream, never
 * "recently"), the title and the dek. Money-discipline's sibling rule for dates: the card never
 * parses or formats a date — `dateLabel` + `dateTime` arrive pre-computed from
 * `core/content`'s `formatJournalDate`, exactly as `ProductCard` receives pre-formatted prices.
 *
 * Image delivery is the caller's (canon §3 — `ui/` never builds a vendor URL): `image` is the
 * resolved slice, or `null` for a post whose hero could not be resolved, in which case the sunken
 * frame IS the placeholder (UX-008) and the card is still a whole-tile link.
 */

/** The resolved hero slice: URLs built by the app from the post's `heroMediaId` → Postgres `Media`. */
export type JournalCardMedia = {
  readonly src: string;
  readonly srcSet: string | null;
  readonly sizes: string | null;
  /** Human-written alt (the post's `heroAltText`) — never the post title (rule 5). */
  readonly alt: string;
  /** Intrinsic dimensions from the Media row — `width`/`height` on EVERY `<img>` (CLS 0). */
  readonly width: number;
  readonly height: number;
};

export type JournalCardProps = {
  /** A stable id for the title/label association — the post slug. */
  readonly id: string;
  /** The post route — `/journal/{slug}` (phase 14's route; an inert link today). */
  readonly href: string;
  readonly title: string;
  readonly dek: string | null;
  /** Formatted human date ("7 March 2026"), or `null` to omit the dateline. */
  readonly dateLabel: string | null;
  /** Machine `YYYY-MM-DD` for `<time dateTime>`, paired with `dateLabel`. */
  readonly dateTime: string | null;
  readonly image: JournalCardMedia | null;
  /** Above-the-fold cards load eager; below-the-fold lazy (§18.3.7). */
  readonly eager?: boolean;
};

export function JournalCard({
  id,
  href,
  title,
  dek,
  dateLabel,
  dateTime,
  image,
  eager = false,
}: JournalCardProps) {
  const titleId = `journal-card-title-${id}`;
  return (
    <article className="ui-journal-card">
      <a className="ui-journal-card__link focus-on-image" href={href} aria-labelledby={titleId}>
        {/* Phase 15e: the ONE image component. The 3:2 box is reserved by the frame, and the
            motif behind it IS the placeholder and the failure state (UX-008) — a post whose hero
            cannot be resolved still renders a composed card, never a broken icon. */}
        <ImageFrame
          source={image}
          seed={id}
          frameClassName="ui-journal-card__frame"
          imageClassName="ui-journal-card__image"
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
        />
        <span className="ui-journal-card__meta">
          {dateLabel !== null && dateTime !== null && (
            <time className="ui-journal-card__date text-micro" dateTime={dateTime}>
              {dateLabel}
            </time>
          )}
          <span id={titleId} className={cn('ui-journal-card__title', 'font-display')}>
            {title}
          </span>
          {dek !== null && dek.trim() !== '' && (
            <span className="ui-journal-card__dek text-body-s">{dek}</span>
          )}
        </span>
      </a>
    </article>
  );
}
