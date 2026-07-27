import { ImageFrame } from '@repo/ui';

import type { HomeImageSlice } from '../../../../../lib/home/media';

/**
 * The full-bleed Journal Post hero (phase 14b §2 section 3; PRD §5.1.18, §15.28).
 *
 * It is the LCP (PERF-200 / §4 rule 6): in the initial HTML, `width`/`height` declared,
 * `fetchpriority="high"`, `loading="eager"` — NEVER lazy. `radius.none`. Full-bleed at every
 * breakpoint (`width: 100%` of the article, which is the viewport width — not `100vw`, so a desktop
 * scrollbar can never create a horizontal scroll). In landscape the frame insets by
 * `env(safe-area-inset-left/right)` so a notch never eats the photograph (§15.17); the CSS lives in
 * `styles.css`.
 *
 * CLS 0.00: the frame reserves its box from a fixed aspect ratio, so the image's arrival shifts
 * nothing (UX-039). When the hero could not be resolved (a cold DAM), the sunken frame IS the
 * placeholder (UX-008) and the alt text is still announced by the surrounding markup — never a 500.
 */
export function JournalHero({
  image,
  seed,
}: {
  readonly image: HomeImageSlice | null;
  /** The post slug — the motif seed, so a post keeps its placeholder across reloads (15e). */
  readonly seed: string;
}) {
  return (
    <div className="ui-journal-post__hero">
      <ImageFrame
        source={image}
        seed={seed}
        frameClassName="ui-journal-post__hero-frame"
        imageClassName="ui-journal-post__hero-image"
        loading="eager"
        fetchPriority="high"
        decoding="async"
      />
    </div>
  );
}
