import { h2, p, page, pLinked, pullQuote } from './blocks';

/**
 * /pages/about — PRD §5.1.15, template `editorial-long` (phase 12E §2.2). The `<h1>` is the
 * phase-locked verbatim sentence — it IS the title, because the page owns exactly one H1 and
 * the title is it. Facts match the seeded artisan record (db/seed/data/artisan.ts): Aarti,
 * Kangra Valley, 14 years, the north window, photographed the day it is finished (NN-10 —
 * placeholder-realistic seed copy, owner-editable in Sanity).
 *
 * PHASE 14g (D1/D4): the `/commissions` link is gone — that route is phase 43 (M4) — and the
 * return-shipping promise now repeats the ONE published rule (`returns-module.tsx`) instead of
 * a friendlier version of it.
 */
export const about = page({
  slug: 'about',
  title: 'One studio. One pair of hands.',
  dek: 'Who is behind this shop, what gets made here, and what I will always tell you before you buy.',
  seoTitle: 'About the studio',
  seoDescription:
    'A single studio in the Kangra Valley painting Madhubani, Gond and Pichwai work by hand. Who makes each piece, how it is photographed, and the three promises behind every sale.',
  hero: {
    mediaId: 'loom-and-ochre/seed/studio/the-workroom',
    altText:
      'The workroom in morning light: a paper-strewn table under a north window, pigment bowls at one edge and a half-finished Madhubani painting taped flat in the middle.',
  },
  body: [
    p(
      'I paint traditional Indian folk work — Madhubani from Mithila, Gond, and Pichwai — by hand, one piece at a time, in a single room in the Kangra Valley in Himachal Pradesh. This page tells you who I am, plainly, so you can decide whether to trust me with a wall in your home.',
    ),
    h2('Where this began'),
    p(
      'I learned the Mithila line the slow way, from my grandmother, filling the margins of her wedding-season kohbar drawings before I was allowed a wall of my own. I have been practising for fourteen years, and painting full-time from this room since 2019. The paper is handmade, the pigments are ground and mixed here, and the nib pens are the same kind she used.',
    ),
    h2('What I make, and what I refuse'),
    p(
      'Everything in the shop is one of three traditions: Madhubani and Mithila work, Gond painting, and Pichwai with Kalamkari narrative pieces. Most of it exists exactly once. Some are small editioned runs, numbered by hand, and the edition size never grows.',
    ),
    p(
      'Just as important is what this shop will never carry: no drop-shipping, no resale of anyone else’s work, no AI imagery, no stock photography, and no reviews written by anyone but real buyers. If that sounds ordinary, look around at how rare it has become.',
    ),
    h2('How I photograph'),
    p(
      'Every photograph on this site is of the actual object, taken by me, in daylight, in this room. The close-up of a flaw is the actual flaw. If a colour cannot be trusted to your screen, the page says so.',
    ),
    pullQuote(
      'The scarcity here is not a sales tactic. There is one of me, and one of most things.',
    ),
    h2('The promises'),
    pLinked(
      'Three promises stand behind every sale. Every one-of-one piece leaves with a signed Certificate of Authenticity naming the work, its materials and its dates. You have fourteen days to ',
      { text: 'return anything, for any reason', href: '/pages/returns' },
      ", and I pay the return shipping if it arrived damaged or wasn't as described. And every parcel is ",
      { text: 'insured and photographed before it ships', href: '/pages/shipping' },
      ', so a courier’s mistake is never your loss.',
    ),
    // D1 (14g): `/commissions` is phase 43 (M4) and does not exist. Nothing in M1 links to it;
    // the invitation lands on the contact page, where a commission is one of the topics.
    pLinked(
      'If you want a piece made for you — a size, a story, a wall — ',
      { text: 'write to me', href: '/pages/contact' },
      ' and I will tell you honestly whether my hands have room. And if you just want to see what is finished and available today, ',
      { text: 'the shop is here', href: '/shop' },
      '.',
    ),
  ],
});
