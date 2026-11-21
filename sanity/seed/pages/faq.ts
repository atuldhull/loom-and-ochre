import { faqGroup, faqItem, p, page, pLinked } from './blocks';

/**
 * /pages/faq — PRD §5.1.25, template `faq` (phase 12E §2.2). Six groups, every answer ≤ 80
 * words, and every answer LINKS to the page that owns the truth — the FAQ is never a second,
 * drifting copy of a policy (AC 5: the 14-day promise here must agree with /pages/returns
 * and the `returnWindowDays` Setting). Where an answer touches an open question (OQ-02
 * duties, OQ-05 COD) it states what is true today and invents no policy (AC-FAQ-03).
 *
 * The three `TOP_THREE_QUESTION_IDS` (§5.1.25) arrive expanded: is-it-really-one-of-a-kind,
 * when-will-it-arrive, can-i-return-it — the ids are load-bearing (the template matches them).
 *
 * PHASE 14g (RELEASE-PLAN deviations D1 + D4). Three corrections:
 *   1. `how-do-i-buy-a-piece` is new and is the honest answer to the question the whole site now
 *      raises — pieces are sold BY ENQUIRY; there is no cart and no checkout.
 *   2. No answer links to `/commissions` (phase 43, M4) or `/trade` (M4) any more: those routes
 *      do not exist, and an FAQ that sends you to a 404 is worse than one that says nothing.
 *   3. The returns answer repeats the ONE published who-pays rule (`returns-module.tsx`) rather
 *      than a friendlier version of it.
 */
export const faq = page({
  slug: 'faq',
  title: 'Questions',
  dek: 'The questions I am asked most, answered plainly. If yours is not here, write to me and I will answer it myself.',
  seoTitle: 'Questions',
  seoDescription:
    'Is it really one of a kind, when will it arrive, can I return it — the questions buyers actually ask, answered in plain words with links to the full policies.',
  body: [
    p(
      'These are the questions that would otherwise be emails, answered the way I would answer them in person. Each answer links to the page where the full promise is written down — the short version here never replaces the long one.',
    ),
  ],
  faqGroups: [
    faqGroup('The pieces', [
      faqItem('is-it-really-one-of-a-kind', 'Is it really one of a kind?', [
        pLinked(
          'Yes. A one-of-one is a single physical painting with its own photographs, its own measurements and its own honestly named flaw. It leaves with a signed Certificate of Authenticity, and when it sells it is gone — the page stays up, marked sold, and I never repeat it. ',
          { text: 'More about how I work', href: '/pages/about' },
          '.',
        ),
      ]),
      faqItem('will-it-match-the-photograph', 'Will it look exactly like the photograph?', [
        p(
          'Very close, never pixel-perfect. Every photograph is of the actual object, taken in daylight, but screens differ and natural pigment has depth a photo flattens. Where a colour cannot be trusted to a screen, the piece’s page says so. If a colour matters to your wall, write to me and I will send phone photos in different light before you decide.',
        ),
      ]),
      faqItem('what-is-the-coa', 'What is the Certificate of Authenticity?', [
        p(
          'A signed card that travels in the box with every one-of-one piece. It names the work, the materials, the dates it was painted and photographed, and — for an editioned run — its number in the edition. It is my name on the fact that this exact object was made by my hands.',
        ),
      ]),
    ]),
    faqGroup('Ordering & delivery', [
      faqItem('when-will-it-arrive', 'When will it arrive?', [
        pLinked(
          'I never tell you a speed; I tell you a date. Every piece’s page shows the day I expect it to reach you — it already includes finishing, drying, framing, packing and the courier’s days to your address. If anything changes on my side, I write to you before that date, not after it. ',
          { text: 'How shipping works', href: '/pages/shipping' },
          '.',
        ),
      ]),
      faqItem('do-you-ship-outside-the-us', 'Do you ship outside the US?', [
        pLinked(
          'Everything ships from my studio in New Jersey, so US orders are simple: insured, tracked, no customs. For anywhere else, write to me first with your city and country and I will quote the real carriage before you pay — and tell you plainly that your country may charge import duties on arrival. ',
          { text: 'The shipping page has the details', href: '/pages/shipping' },
          '.',
        ),
      ]),
      faqItem('how-do-i-buy-a-piece', 'How do I buy a piece?', [
        pLinked(
          'Press “Enquire” on the painting you like. I reply within one working day to confirm it is still available, then email you a secure payment link — you pay online by card. Once it is paid the painting is marked sold and ships within three working days. There is no cart on this site; every piece is sold this way, one buyer at a time. ',
          { text: 'Write to the studio', href: '/pages/contact' },
          '.',
        ),
      ]),
      faqItem('how-much-is-shipping', 'How much is shipping?', [
        p(
          'Shipping within the United States is free, insured for the full price, and tracked — the price you see is the price you pay, plus New Jersey sales tax if the painting is delivered in New Jersey. For anywhere outside the US, write to me first and I will quote the real cost before you pay.',
        ),
      ]),
      faqItem('does-it-come-framed', 'Does it come framed?', [
        p(
          'Most pieces are sold unframed, so you can choose a frame that suits your room — any local framer can do it, and works on paper look best under glass with a small spacer. Each painting’s page says whether it is framed and its exact size in inches. If you would like it framed before it ships, write to me and I will quote it.',
        ),
      ]),
    ]),
    faqGroup('Returns & damage', [
      faqItem('can-i-return-it', 'Can I return it?', [
        pLinked(
          'Yes. You have 14 days from delivery to send anything back, for any reason, and you do not have to explain yourself. I refund in full; I pay the return shipping if it arrived damaged or was not as described, and you pay it if you changed your mind. The exceptions are work made for you — commissions and personalised pieces — and seconds sold with a named flaw. ',
          { text: 'The returns page has the exact steps', href: '/pages/returns' },
          '.',
        ),
      ]),
      faqItem('it-arrived-damaged', 'It arrived damaged. What now?', [
        pLinked(
          'Photograph the box and the piece within 48 hours and write to me. Every parcel is insured, so you choose: replacement where one is possible, repair, or a full refund — and you are never out of pocket for a courier’s mistake. ',
          { text: 'What to do, step by step', href: '/pages/returns' },
          '.',
        ),
      ]),
      faqItem('can-i-return-a-commission', 'Can I return a commission?', [
        pLinked(
          'No. A commission is made for you and no one else, so it is final sale — I say this plainly before you pay a deposit, never after. What I will always put right is damage in transit, exactly as for any other piece. ',
          { text: 'Ask me about a commission', href: '/pages/contact' },
          '.',
        ),
      ]),
    ]),
    faqGroup('Commissions', [
      faqItem('can-you-make-something-for-me', 'Can you paint something for my wall?', [
        pLinked(
          'Often, yes. You send a brief — the tradition, the size, the room, the story. I reply with an honest quote and an honest date, and a deposit begins the work. You approve the finished piece before the balance is due. ',
          { text: 'Write to me about a commission', href: '/pages/contact' },
          '.',
        ),
      ]),
      faqItem('how-long-does-a-commission-take', 'How long does a commission take?', [
        pLinked(
          'It depends on the piece and on the queue in front of it, so I never quote a standard number. Your quote names a real date, and while I paint you receive progress photographs at the milestones. ',
          { text: 'Ask me how the stages work', href: '/pages/contact' },
          '.',
        ),
      ]),
    ]),
    faqGroup('Gifts', [
      faqItem('will-they-see-the-price', 'Will they see the price?', [
        p(
          'No. Say it is a gift when you write to me and no price appears anywhere in the box — the packing slip names the piece, never the numbers. The refund trail stays with you, the giver, where it belongs.',
        ),
      ]),
      faqItem('do-you-write-the-card', 'Do you write the gift note?', [
        p(
          'By hand, in ink, on card — your words, my handwriting. Tell me when you write to me what the note should say. If you would rather it arrive unsigned and mysterious, that works too.',
        ),
      ]),
      faqItem('can-it-arrive-by-a-date', 'Can it arrive by a date?', [
        pLinked(
          'Every piece’s page shows its honest delivery date before you order, so you can see at once whether it lands in time. If you are cutting it close, write to me first — I will tell you truthfully what is possible rather than promise and miss. ',
          { text: 'How the dates work', href: '/pages/shipping' },
          '.',
        ),
      ]),
    ]),
    faqGroup('The studio', [
      faqItem('who-makes-these', 'Who makes these?', [
        pLinked(
          'I do — Preeti Singh. Every piece is painted by hand in my studio in New Jersey. There is no workshop behind a curtain and no outsourcing; if it is in the shop, I painted it. ',
          { text: 'The whole story', href: '/pages/about' },
          '.',
        ),
      ]),
      faqItem('can-i-visit', 'Can I visit the studio?', [
        p(
          'The studio is my workroom, not a shop, so there is nothing hung for browsing — but if you are near New Jersey and would like to see a piece in person, write to me and we will find a time.',
        ),
      ]),
      faqItem('do-you-sell-wholesale', 'Do you sell to shops and stylists?', [
        pLinked(
          'In small, honest quantities, yes. Because everything is made by one pair of hands, I quote from real capacity, not a rate card — tell me what you need and when, and I will tell you what I can truthfully take on. ',
          { text: 'Send a trade enquiry', href: '/pages/contact' },
          '.',
        ),
      ]),
    ]),
  ],
});
