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
  dek: 'One pair of hands, one north-lit room, and the traditions I paint by hand — Madhubani, Gond and Pichwai.',
  seoTitle: 'The studio — the maker behind the work',
  seoDescription:
    'Meet the single maker behind the shop: fourteen years painting Madhubani, Gond and Pichwai work by hand, in one room in the Kangra Valley, photographed the day each piece is finished.',
  body: [
    p(
      'I am the only maker here. Everything in the shop was drawn, painted, dried and photographed by me, in one room with a north window, and most of it exists exactly once.',
    ),
    p(
      'I learned the Mithila line the slow way, filling the margins of my grandmother’s wedding-season drawings before I was trusted with a wall of my own. Fourteen years on, I still grind the pigments, cut the nib pens, and wait for the light rather than fight it. Madhubani taught me patience; Gond taught me that a line can hold a whole forest; Pichwai taught me devotion as a discipline, not a mood.',
    ),
    p(
      'I work slowly on purpose. A painting is finished when it is finished, not when a calendar says so, and I would rather tell you a true delivery date than a flattering one. When a piece has a flaw — a fibre in the paper, a place where the ochre pooled — I photograph the flaw and name it, because you are buying an object made by a person, not a print run.',
    ),
    p(
      'The scarcity here is not a tactic. There is one of me, and one of most things. If a wall in your home is waiting for something made entirely by hand, I would be honoured for it to be mine.',
    ),
  ],
  studioProfile: {
    portraitMediaId: 'loom-and-ochre/seed/artisan/portrait',
    portraitAltText:
      'The painter seated at her work table by the north window, a nib pen in hand over a half-finished Madhubani panel, steel pigment bowls at her elbow.',
    practisingSinceYear: 2012,
    oneSentence:
      'I make everything here myself, in a room with a north window, and I photograph it on the day it is finished.',
    processStills: [
      {
        mediaId: 'loom-and-ochre/seed/studio/grinding-pigment',
        altText:
          'Two hands grinding ochre against a stone slab, a small heap of rust-red powder gathering at the edge.',
        caption:
          'First, the colour: pigment ground by hand each morning, only as much as the day needs.',
      },
      {
        mediaId: 'loom-and-ochre/seed/studio/the-kachni-line',
        altText:
          'A nib pen drawing fine parallel hatching across a lotus petal on handmade paper, the earlier outline still wet.',
        caption:
          'Then the kachni line — the fine hatching that fills every form, one stroke at a time.',
      },
      {
        mediaId: 'loom-and-ochre/seed/studio/filling-the-fields',
        altText:
          'A brush laying flat colour into the bordered fields of a Gond bird, the black outline holding each area apart.',
        caption:
          'Filling the fields: flat, patient colour inside the drawn borders, left to dry between passes.',
      },
      {
        mediaId: 'loom-and-ochre/seed/studio/photographing-in-daylight',
        altText:
          'A finished painting taped flat to a board under the window, a camera on a tripod angled over it in daylight.',
        caption:
          'Last, the photograph — taken here, in daylight, on the day the painting is finished.',
      },
    ],
    signatureMediaId: 'loom-and-ochre/seed/artisan/signature',
    willNotDo: [
      'No drop-shipping, and no resale of anyone else’s work.',
      'No AI imagery and no stock photography — every picture is of the actual object.',
      'No reviews written by anyone but real buyers.',
      'No staged scarcity — the numbers on this page are only ever the real ones.',
    ],
  },
});
