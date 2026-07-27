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
    'The newest work to leave my table, straight from the last varnish day. I photograph each piece the week it is finished, so what you see here is what the studio smells of right now: fresh pigment, wet paper, and whatever story would not let go of me this month.',
  ),
  editorial(
    'one-of-one',
    'One of One',
    'A single finished Madhubani painting propped on a wooden easel in flat north light.',
    'Each of these exists exactly once. I paint them without a tracing, so the line can never be repeated — not even by me. Every piece ships with its own photographs, its honest flaw, and a signed certificate naming the day it left my hands.',
  ),
  editorial(
    'gifts-under-3000',
    'Gifts under ₹3,000',
    'Three small framed folk paintings wrapped partway in plain brown paper and cotton string.',
    'Small works, honestly priced — every piece here is under three thousand rupees, and none of them is lesser work. These are the paintings I make between the big commissions, when a single bird or a border pattern asks to stand on its own.',
  ),
  editorial(
    'gifts-for-a-new-home',
    'Gifts for a New Home',
    'A kohbar painting hung on a whitewashed wall beside a doorway strung with fresh marigolds.',
    'Paintings that settle a new house: kohbars for thresholds, trees of life for the first wall you see in the morning, fish and peacocks for luck. Everything here is chosen because it belongs near a doorway or above a table where people will actually sit.',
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
