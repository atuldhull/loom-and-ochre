import { seedId } from '../../db/seed/ids';

/**
 * The HOME_MODULE seed — phase 13c verification aid, the exact analogue of the page/collection
 * seed (`scripts/sanity-seed.ts`). There is no real Sanity account (the hard rules keep it on its
 * honest UNCONFIGURED default), so `pnpm sanity:seed` WARMS the last-good cache the storefront
 * reads with what a real publish would leave behind: the ordered home-module stack. Each raw
 * document is run through the SAME `mapHomeModules` boundary a live read uses (strict Zod + the
 * DM-10 data guard), so what we cache is exactly what the port would return.
 *
 * The `heroMediaId`s are OUR Postgres `Media` uuids (Sanity references our ids, never owns them):
 * the HERO module points at a seeded product hero, the MAKER module at the seeded studio portrait
 * (db/seed/data/artisan.ts). PROCESS / CATEGORY_TILES / JOURNAL_TEASER read their imagery from
 * Postgres directly (DM-10), so their docs carry words only. `heroAltText` is required on every
 * HOME_MODULE by the phase-12A schema, so each doc supplies an honest one even when it has no hero.
 *
 * These are placeholder-realistic, owner-editable words — never a price, count or availability
 * (DM-10); a commercial key here would be dropped by the same guard that guards a live read.
 */

// The studio's own Tree of Life with Peacocks (db/catalogue) — a real photograph, not the demo seed's.
const HERO_MEDIA_ID = seedId('media', 'catalogue:tree-of-life-with-peacocks:HERO');

/** One normal Portable Text paragraph — the shape phase 12A froze (`block` + `span` children). */
function paragraph(text: string): unknown {
  return { _type: 'block', style: 'normal', children: [{ _type: 'span', text }] };
}

export const seedHomeModules: readonly unknown[] = [
  {
    moduleType: 'HERO',
    order: 0,
    heading: 'Folk painting, made one at a time',
    bodyPortableText: [
      paragraph(
        'Madhubani, Gond and Pichwai-style paintings by Preeti Singh, painted by hand in her New Jersey studio — most of them one of a kind, each with its own story and a certificate of authenticity.',
      ),
    ],
    heroMediaId: HERO_MEDIA_ID,
    heroAltText:
      'A tree of life in white and gold filling a black ground, with two peacocks at its base and a floral border all around.',
  },
  {
    moduleType: 'FEATURED_COLLECTION',
    order: 1,
    heading: 'This season in the studio',
    heroAltText: 'The featured collection band.',
  },
  {
    moduleType: 'NEW_ARRIVALS',
    order: 2,
    heading: 'Just off the table',
    heroAltText: 'The new-arrivals grid.',
  },
  {
    moduleType: 'ONE_OF_ONE',
    order: 3,
    heading: 'One of one',
    heroAltText: 'The one-of-a-kind spotlight.',
  },
  {
    moduleType: 'MAKER',
    order: 4,
    heading: 'One studio, one pair of hands',
    bodyPortableText: [
      paragraph(
        'I paint everything here myself and photograph each piece when it is finished. The scarcity is not a tactic — there is one of me, and one of most things.',
      ),
    ],
    heroAltText: 'The maker module.',
  },
  {
    moduleType: 'PROCESS',
    order: 5,
    heading: 'How it is made',
    bodyPortableText: [
      paragraph(
        'Every line is drawn and every colour laid in by hand — the fine black kachni line, the flat bharni fills, the patterned borders. Every stage happens in the same studio, by the same hands.',
      ),
    ],
    heroAltText: 'The process module.',
  },
  {
    moduleType: 'CATEGORY_TILES',
    order: 6,
    heading: 'The traditions',
    heroAltText: 'The category tiles.',
  },
  // No JOURNAL module until the studio has written its own posts.
];
