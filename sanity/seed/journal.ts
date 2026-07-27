import { seedId } from '../../db/seed/ids';

/**
 * The JOURNAL_POST seed — the /journal index (phase 14a) and the homepage teaser (phase 13c) both
 * read this ONE list (`JOURNAL_POST_LIST`, key `all`). There is no real Sanity account, so
 * `pnpm sanity:seed` warms the last-good cache with what a publish would leave. Each raw doc runs
 * through the same `mapJournalPosts` boundary a live read uses (strict Zod + DM-10), so the cache
 * holds exactly the port's shape. `heroMediaId` is OUR Postgres `Media` uuid; the bytes resolve
 * from Postgres (DM-10 — never a price, count or availability from Sanity).
 *
 * The set proves BOTH selection and pagination:
 *  - THIRTEEN published posts with distinct, descending `publishedAt` dates ⇒ /journal shows 12 on
 *    page 1 (the newest as the editorial lead) and the 13th on page 2 (14a AC 2); the homepage
 *    teaser still shows only the THREE newest published (13c, FR-HOME-004).
 *  - ONE future-dated post and ONE draft (no `publishedAt`) ⇒ neither ever appears on either
 *    surface (14a AC 1): "published" means `publishedAt` is set AND not in the future.
 */

/** Three real seeded HERO media rows, cycled so every card's hero resolves (width/height ⇒ no CLS). */
const HERO_SLUGS = [
  'the-tree-of-life-at-first-light',
  'tree-of-life-giclee-no-1',
  'tree-of-life-giclee-no-7',
] as const;

const heroMediaId = (index: number): string =>
  seedId('media', `product:${HERO_SLUGS[index % HERO_SLUGS.length]}:HERO`);

/** One Portable Text `block` — a paragraph by default, or a heading when `style` is given. */
function block(text: string, style: 'normal' | 'h2' | 'h3' = 'normal'): unknown {
  return { _type: 'block', style, children: [{ _type: 'span', text }] };
}

/** One normal Portable Text paragraph. */
function paragraph(text: string): unknown {
  return block(text);
}

type SeedPost = {
  readonly slug: string;
  readonly title: string;
  readonly dek: string;
  readonly publishedAt: string | null;
  readonly heroAltText: string;
  readonly body: string;
  /**
   * An OPTIONAL richer Portable Text body (phase 14b): most posts are a single paragraph, but ONE
   * exercises every block type the renderer must handle — `block` (paragraph + H2 + H3), `imageBlock`,
   * `pullQuote`, `productBlock` (renders nothing until 14c) and an UNKNOWN type (renders nothing).
   * Only `block`-type text counts toward reading time, so this stays "1 min read".
   */
  readonly bodyBlocks?: readonly unknown[];
  /**
   * Phase 14c: the Product slugs behind `relatedProductIds[]` — the shop-the-story rail. Mapped to
   * our Postgres uuids the same way the inline `productBlock` id is. Deliberately includes a
   * SOLD_ARCHIVED piece (`tree-of-life-giclee-no-3`) so the rail's sold treatment renders against
   * the honest seed, with no DB mutation. Absent ⇒ no rail (the empty-`relatedProductIds[]` case).
   */
  readonly relatedSlugs?: readonly string[];
};

/** The thirteen published posts, newest first — plus a future post and a draft that must not show. */
const POSTS: readonly SeedPost[] = [
  {
    slug: 'a-dry-monsoon-and-my-paper',
    title: 'What a dry monsoon does to my paper',
    dek: 'Handmade sheets drink the weather — a thin year changes how they take colour.',
    publishedAt: '2026-07-10T09:00:00.000Z',
    heroAltText:
      'Sheets of handmade cotton-rag paper drying on a string in front of an open workroom window.',
    body: 'When the rains are late the paper stays crisp, and a crisp sheet fights the brush for a week before it settles.',
  },
  {
    slug: 'grinding-ochre',
    title: 'Grinding ochre by the north window',
    dek: 'Where the colour comes from, and why I still mix every batch by hand.',
    publishedAt: '2026-06-24T09:00:00.000Z',
    heroAltText:
      'A steel bowl of ground ochre pigment beside a nib pen on a paper-strewn table in daylight.',
    body: 'The pigment is the slow part, and the part I will not shortcut.',
    // The one post that exercises the whole renderer (phase 14b §6 / verification step 2). Heading
    // levels map faithfully (H2 → H3, never skipped); the imageBlock bleeds; the productBlock and the
    // unknown block render NOTHING and must not throw — the paragraphs around them still render.
    bodyBlocks: [
      block('The pigment is the slow part, and the part I will not shortcut.'),
      block('Where the ochre comes from', 'h2'),
      block('I dig it damp, dry it on the sill, and grind it in small batches by the window.'),
      {
        _type: 'imageBlock',
        mediaId: 'loom-and-ochre/seed/journal/grinding-ochre-bench',
        altText: 'A muller grinding a heap of ochre pigment to a paste on a slab of ground glass.',
      },
      {
        _type: 'pullQuote',
        quote: 'A colour you grind yourself behaves differently under the brush.',
        attribution: 'From the bench',
      },
      block('How fine is fine enough', 'h3'),
      block('Fine enough that it flows off the nib without dragging, and no finer.'),
      // 14c: a LIVE productBlock — its title/hero/price/availability read from Postgres per request.
      // `the-tree-of-life-at-first-light` is a live ONE_OF_A_KIND painting (the live-block state).
      { _type: 'productBlock', productId: seedId('product', 'the-tree-of-life-at-first-light') },
      block('The first print of the run has already gone.'),
      // 14c: a SOLD productBlock — `tree-of-life-giclee-no-3` is SOLD_ARCHIVED in the seed, so the
      // inline sold treatment (scrim, visually-hidden "Sold.", the found-a-home line and the two
      // recovery CTAs) renders against the honest seed with no DB mutation (AC 2).
      { _type: 'productBlock', productId: seedId('product', 'tree-of-life-giclee-no-3') },
      // An unrecognised block type: a bad document degrades a paragraph, never the page (AC 3).
      { _type: 'marginNote', note: 'A block type the closed renderer does not know.' },
      block('Then I mix only what the morning needs, and grind again tomorrow.'),
    ],
    // 14c: the shop-the-story rail — the Tree of Life family, including the sold No. 3 (its sold
    // treatment renders in the rail too) and the LIMITED_STOCK print run.
    relatedSlugs: [
      'the-tree-of-life-at-first-light',
      'tree-of-life-giclee-no-1',
      'tree-of-life-giclee-no-3',
      'tree-of-life-giclee-print-run',
    ],
  },
  {
    slug: 'a-gond-dot-is-never-just-a-dot',
    title: 'Why a Gond dot is never just a dot',
    dek: 'The dotted fill is rhythm, not decoration — it tells you which way the body moves.',
    publishedAt: '2026-06-02T09:00:00.000Z',
    heroAltText:
      'A close view of a Gond painting where rows of fine dots follow the curve of an animal’s flank.',
    body: 'I lay the dots along the muscle, not across it, so a still deer still looks like it could bolt.',
  },
  {
    slug: 'pichwai-blues-and-real-indigo',
    title: 'Pichwai blues, and the cost of real indigo',
    dek: 'A true indigo is expensive and slow. I have stopped apologising for both.',
    publishedAt: '2026-05-15T09:00:00.000Z',
    heroAltText:
      'A shallow dish of deep indigo paint beside a Pichwai study of a cow against a night sky.',
    body: 'Synthetic blue is cheaper and flatter; the real thing shifts as the light moves across the room, which is the whole point.',
  },
  {
    slug: 'the-kachni-line',
    title: 'The kachni line, one stroke at a time',
    dek: 'The fine black linework that holds a Mithila painting together.',
    publishedAt: '2026-05-02T09:00:00.000Z',
    heroAltText: 'A close view of fine black kachni linework crossing the grain of handmade paper.',
    body: 'Kachni is the discipline the whole painting rests on.',
  },
  {
    slug: 'stretching-handmade-sheets',
    title: 'Stretching handmade sheets without tearing them',
    dek: 'A deckle edge is fragile. Getting a sheet flat and taut is half the day.',
    publishedAt: '2026-04-11T09:00:00.000Z',
    heroAltText: 'Hands taping a sheet of handmade paper flat to a wooden board at its four edges.',
    body: 'I wet the sheet, tape it while it is still giving, and let it dry into tension overnight.',
  },
  {
    slug: 'the-fish-the-peacock-and-what-they-mean',
    title: 'The fish, the peacock, and what they’re for',
    dek: 'The motifs are not clip-art. Each one is a small wish for the person it’s painted for.',
    publishedAt: '2026-03-20T09:00:00.000Z',
    heroAltText:
      'A Madhubani panel with a pair of fish and a peacock arranged around a central flowering tree.',
    body: 'A fish is for plenty, a peacock for the monsoon; I choose them the way you would choose words.',
  },
  {
    slug: 'photographing-the-flaw',
    title: 'Photographing the flaw, not hiding it',
    dek: 'Why every listing shows the honest imperfection up close.',
    publishedAt: '2026-03-07T09:00:00.000Z',
    heroAltText:
      'A macro photograph of a small deckle-edge irregularity on the border of a painting.',
    body: 'If a piece has a flaw, you will see it before you buy it.',
  },
  {
    slug: 'mixing-a-black-that-stays-black',
    title: 'Mixing a black that stays black',
    dek: 'Lamp-black fades to grey if you rush it. This is the part I test on scrap first.',
    publishedAt: '2026-02-18T09:00:00.000Z',
    heroAltText:
      'A small pot of hand-mixed lamp-black ink with a test stroke drying on scrap paper.',
    body: 'I bind the soot with a little gum and a lot of patience, then paint a line and wait a day to trust it.',
  },
  {
    slug: 'a-commission-i-turned-down',
    title: 'A commission I turned down, and why',
    dek: 'Saying no to the wrong brief is part of keeping the work honest.',
    publishedAt: '2026-02-01T09:00:00.000Z',
    heroAltText: 'A notebook open to a hand-sketched commission brief beside a cup of cold tea.',
    body: 'It wanted a tradition’s look with none of its meaning, and I would rather lose the order than do that.',
  },
  {
    slug: 'a-year-of-mornings',
    title: 'A year of mornings at the table',
    dek: 'Looking back at twelve months of work in one small room.',
    publishedAt: '2026-01-12T09:00:00.000Z',
    heroAltText: 'The workroom table at dawn, a half-finished painting taped flat in the middle.',
    body: 'Most of what I make begins before the house is awake.',
  },
  {
    slug: 'packing-a-painting-flat',
    title: 'Packing a painting so it arrives flat',
    dek: 'The work is only finished when it reaches you uncreased. Here is how it travels.',
    publishedAt: '2025-12-20T09:00:00.000Z',
    heroAltText:
      'A finished painting laid between rigid boards and glassine ready to slide into a flat mailer.',
    body: 'Glassine against the paint, a rigid board each side, and a box that will not bend — corners are where journeys go wrong.',
  },
  {
    slug: 'brushes-from-squirrel-and-cane',
    title: 'The brushes I make from squirrel and cane',
    dek: 'The finest lines come from a brush I tie myself. A shop brush cannot do it.',
    publishedAt: '2025-11-30T09:00:00.000Z',
    heroAltText:
      'A hand-tied brush of fine hair bound to a slim cane handle resting across an ink pot.',
    body: 'A few hairs, a length of cane, and a knot I have tied a thousand times make the line the whole tradition depends on.',
  },
  // Future-dated — scheduled, not yet published: must never appear (14a AC 1).
  {
    slug: 'next-springs-indigo',
    title: 'Next spring’s indigo, already planned',
    dek: 'A note written ahead of time — it should stay hidden until its date.',
    publishedAt: '2027-01-01T09:00:00.000Z',
    heroAltText: 'A calendar page turned to next year beside a jar of dried indigo leaves.',
    body: 'If you can read this on the site, the future-date filter is broken.',
  },
  // Draft — no publishedAt: must never appear (14a AC 1).
  {
    slug: 'an-unfinished-note-on-gold-leaf',
    title: 'An unfinished note on gold leaf',
    dek: 'A draft I have not finished thinking through.',
    publishedAt: null,
    heroAltText:
      'A booklet of gold leaf half-open on a dark cloth, one sheet lifting in a draught.',
    body: 'This one is not ready, and a draft must never reach the index.',
  },
];

export const seedJournalPosts: readonly unknown[] = POSTS.map((post, index) => ({
  slug: post.slug,
  title: post.title,
  dek: post.dek,
  publishedAt: post.publishedAt,
  heroMediaId: heroMediaId(index),
  heroAltText: post.heroAltText,
  bodyPortableText: post.bodyBlocks ?? [paragraph(post.body)],
  // 14c: our Postgres Product uuids (DM-10 — Sanity stores only the id; title/price/availability are
  // read live from Postgres). Mapped the same way the inline `productBlock` id is.
  relatedProductIds: (post.relatedSlugs ?? []).map((productSlug) => seedId('product', productSlug)),
}));
