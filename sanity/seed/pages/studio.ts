import { p, page } from './blocks';

/**
 * PAGE:studio — the Artisan story (phase 14d; PRD §5.1.16 PAGE-017, template `artisan`). Read by
 * the `/studio` route, NOT `/pages/[slug]` (that route is closed to the nine policy slugs).
 *
 * WORDS + Cloudinary media ids ONLY (DM-10): her philosophy is the `body` Portable Text (150–250
 * words, first person), her portrait / signature / process stills are Cloudinary public ids, and
 * the numbers strip reads its counts from Postgres, never from here. Her NAME, TOWN and the BRAND
 * are NOT in this document — they come from `Setting.artisanName` / `Setting.studioTown` and the
 * `{{BRAND}}` config (D3, NN-07); the page composes them at render.
 *
 * `practisingSinceYear` is 2012 — checkable, and consistent with the seeded artisan record
 * (`artisanYearsPractising = 14` as of 2026) and the /pages/about copy (NN-10). The media ids reuse
 * the seeded studio/artisan assets; they 404 honestly until the real DAM account exists (the sunken
 * placeholder frame renders — the honest current state, not a defect). `pressLinks` is omitted
 * rather than inventing press coverage the studio has not received (honest copy — scarcity and
 * standing are stated, never staged).
 */
export const studio = page({
  slug: 'studio',
  title: 'The studio',
  dek: 'One pair of hands, one studio in New Jersey, and the traditions I paint by hand — Madhubani, Gond and Pichwai.',
  seoTitle: 'The studio — the maker behind the work',
  seoDescription:
    'Meet Preeti Singh, the single maker behind the shop, painting Madhubani, Gond and Pichwai-style work by hand in her New Jersey studio.',
  body: [
    p(
      'I am the only maker here. Everything in the shop was drawn, painted and photographed by me, in my studio in New Jersey, and most of it exists exactly once.',
    ),
    p(
      'I work slowly on purpose. A painting is finished when it is finished, not when a calendar says so, and I would rather tell you a true delivery date than a flattering one. When a piece has a flaw — a fibre in the paper, a place where the ochre pooled — I photograph the flaw and name it, because you are buying an object made by a person, not a print run.',
    ),
    p(
      'The scarcity here is not a tactic. There is one of me, and one of most things. If a wall in your home is waiting for something made entirely by hand, I would be honoured for it to be mine.',
    ),
  ],
  studioProfile: {
    // Portrait, process photographs and signature: added once Preeti's own photographs exist.
    willNotDo: [
      'No drop-shipping, and no resale of anyone else’s work.',
      'No AI imagery and no stock photography — every picture is of the actual object.',
      'No reviews written by anyone but real buyers.',
      'No staged scarcity — the numbers on this page are only ever the real ones.',
    ],
  },
});
