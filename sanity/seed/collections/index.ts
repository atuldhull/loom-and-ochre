import { seedCollectionId } from '@repo/db/seed/data/collections';

/**
 * Seed COLLECTION_EDITORIAL documents (phase 13a §2.5) — the ≤ 60-word first-person intro
 * for each of the six launch Collections (AMENDMENT-02 §2's re-cut set; the phase file's
 * "eight" predates the amendment). Keyed by OUR Postgres uuid (`seedCollectionId`, FR-CMS-004),
 * warmed through `mapCollectionEditorial` into `lastGoodKey('COLLECTION_EDITORIAL', id)` by
 * `pnpm sanity:seed` — the exact key the reader reads and the webhook deletes.
 *
 * WORDS ONLY (DM-10): no price, no count, no availability lives here — the meta strip's
 * numbers are Postgres aggregates. The sold-archive intro is the §2.5 verbatim copy (the
 * em dash is a literal U+2014 byte — repo trap #5: verify after editing).
 */

export type SeedCollectionEditorial = {
  readonly collectionId: string;
  readonly title: string;
  readonly heroMediaId: string | null;
  readonly heroAltText: string;
  readonly intro: string;
  readonly moduleOrder: readonly string[];
};

const editorial = (
  slug: string,
  title: string,
  heroAltText: string,
  intro: string,
): SeedCollectionEditorial => ({
  collectionId: seedCollectionId(slug),
  title,
  heroMediaId: null, // the hero renders from the Postgres Media row (06c) — words only here
  heroAltText,
  intro,
  moduleOrder: [],
});

export const seedCollectionEditorials: readonly SeedCollectionEditorial[] = [
  editorial(
    'new-arrivals',
    'New Arrivals',
    'A fresh sheet of handmade paper on the studio table, brushes and open pigment shells beside it.',
    'The newest paintings from my studio in New Jersey, photographed once they are finished. Each one is an original, painted by hand — when it sells, it is gone.',
  ),
  editorial(
    'one-of-one',
    'One of One',
    'A single finished Madhubani painting propped on a wooden easel in flat north light.',
    'Each of these exists exactly once — an original painted by hand, not a print. Every piece ships with a certificate of authenticity.',
  ),
  editorial(
    'gifts-under-3000',
    'Smaller Works',
    'Three small framed folk paintings wrapped partway in plain brown paper and cotton string.',
    'Smaller paintings, honestly priced — none of them is lesser work. A single bird, a lotus, a border pattern given room to stand on its own.',
  ),
  editorial(
    'gifts-for-a-new-home',
    'Gifts for a New Home',
    'A kohbar painting hung on a whitewashed wall beside a doorway strung with fresh marigolds.',
    'Paintings that settle a new house: a tree of life for the first wall you see in the morning, lotuses for a quiet corner, a crowded, joyful scene for the room where people gather.',
  ),
  editorial(
    'the-sold-archive',
    'The Sold Archive',
    'Rows of sold paintings photographed flat, each with its edges and signature visible.',
    'Everything here has been sold. It stays up because it is the truest thing I can show you about what I make — and because most of it can be made again, differently, for you.',
  ),
  editorial(
    'made-to-order',
    'Made to Order',
    'An unfinished Gond painting on the work table, one half inked and one half pencil.',
    'These I paint again when you ask, in a fixed format, in the order requests arrive. Each one takes real days — the badge on every piece tells you how many slots are left this month, and that number is true.',
  ),
];
