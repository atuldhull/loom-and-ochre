import { h2, p, page } from './blocks';

/**
 * /pages/returns — PRD §5.1.47 Part A. The two above-the-fold sentences are verbatim (phase
 * 12D §2.6). The "14 days" in the copy is the studio's promise in WORDS (Aarti can edit it);
 * the machine-readable `merchantReturnDays` comes from the `returnWindowDays` Setting, and
 * AC 8 requires the two to agree.
 *
 * PHASE 14g / RELEASE-PLAN DEVIATION D4 — TWO CORRECTIONS, BOTH LEGAL, NOT COSMETIC.
 *
 * 1. **This shop does not take payment yet.** M1 is enquiry-only: there is no cart, no checkout
 *    and no account. A returns policy that describes an online purchase a visitor CANNOT MAKE is
 *    a misleading commercial practice under the Consumer Protection Act 2019 (and the UK CPRs),
 *    so the page now says what is true before it says anything else.
 * 2. **Who pays return shipping now has ONE source.** The PDP's returns module
 *    (`packages/ui/src/pdp/returns-module.tsx`, `returnsBody()` — PRD §6 line 1502 / §7.19)
 *    carries the sentence; this page repeats it WORD FOR WORD rather than stating a second,
 *    friendlier rule. `tests/content/returns-copy.test.ts` fails if the two ever drift apart.
 *    The unconditional "We pay the return shipping" below stays exactly where it belongs — in
 *    the DAMAGE paragraph, where canon §6.3 / FR-RET-002 make it absolute and not editable.
 *    (The changed-mind branch is FLOW-17.2 / OQ-28, still open with the Lead PM; the §7.19
 *    sentence is the only published answer, so it is the only one this page gives.)
 */
export const returns = page({
  slug: 'returns',
  title: 'Returns',
  dek: 'If a piece is not right for you, here is exactly how I put it right — plainly, and without making you feel small for asking.',
  seoTitle: 'Returns',
  seoDescription:
    'Fourteen days to return anything, for any reason, no explanation required. The studio pays return shipping on damage, and every piece is insured.',
  body: [
    p(
      'First, the thing that changes how you read the rest of this page: you cannot buy anything on this site yet. Every piece is sold by enquiry — you write to me, I answer from the studio, and we agree the piece, the price and the delivery between us before any money moves. There is no cart, no checkout and no account here today.',
    ),
    p(
      'So this policy is the promise that stands behind a piece I send you after that conversation. It is written down here, in advance, so you know exactly what you are agreeing to before you agree to it.',
    ),
    h2('The window'),
    p(
      "You have 14 days from delivery to send anything back, for any reason, and you don't have to explain yourself.",
    ),
    p(
      "If it doesn't fit your space, or it isn't what you expected, send it back within 14 days of delivery and I refund you in full. I pay the return shipping if it arrived damaged or wasn't as described; you pay it if you changed your mind.",
    ),
    h2('If it arrived damaged'),
    p(
      'Photograph the box and the piece within 48 hours. We replace, repair or refund — your choice. We pay the return shipping. Every piece is insured.',
    ),
    p(
      'That 48-hour rule is a help, not a trap: insurance covers damage in transit completely, and photographs settle a claim in days instead of weeks. If you miss the 48 hours, write to me anyway — I am not looking for an excuse. You are never out of pocket for a courier’s mistake, and you never have to prove your honesty to me.',
    ),
    h2('How a return works'),
    p(
      'Write to me — the same way you wrote to me to buy it. Tell me whether you would like a replacement, a repair or a refund, and I arrange the collection and send you the label. Pack the piece the way it arrived, in the same materials if you still have them, and hand it to the courier. The moment it is collected, your part is done.',
    ),
    p(
      'Refunds go back the same way you paid, in full, including the original shipping. I process them the day your return is scanned as collected; your bank then takes a few days to show it, which is out of my hands but never out of my sight — if it has not appeared, tell me and I will chase it with you.',
    ),
    h2('The one exception'),
    p(
      'A piece sold as a second — a work with a named, photographed flaw and a lower price because of it — is final sale, because the flaw is the whole point and it is shown to you before you buy. Commissions and personalised pieces are also final sale, for the same honest reason: they were made for you and no one else. Everything else comes back, no questions asked.',
    ),
  ],
});
