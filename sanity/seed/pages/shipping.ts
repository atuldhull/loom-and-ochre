import { bullet, h2, p, page } from './blocks';

/**
 * /pages/shipping — PRD §5.1.48. Real, first-person studio copy; the two locked sentences
 * appear verbatim (phase 12D §2.6). No promised speeds, only dates (D1 / §7.6).
 *
 * PHASE 14g / RELEASE-PLAN DEVIATION D4: the page opens by saying that pieces are sold BY
 * ENQUIRY and that nothing is purchased on this site yet. Describing a checkout a visitor
 * cannot reach is a misleading commercial practice under the Consumer Protection Act 2019
 * (and the UK CPRs) — a legal exposure, not a copy nit. Everything below it is what happens
 * after the enquiry, and it is written down in advance so it can be read before agreeing.
 */
export const shipping = page({
  slug: 'shipping',
  title: 'Shipping',
  dek: 'How your piece travels from my table to your wall, and what I promise about when it arrives.',
  seoTitle: 'Shipping',
  seoDescription:
    'How I pack and send each piece, the date I promise, insured delivery, and how split parcels work when one piece is ready before another.',
  body: [
    p(
      'Every piece is sold by enquiry. How buying works: press “Enquire” on a painting, I confirm it is available and email you a secure payment link, and once it is paid the painting ships within three working days. There is no cart on this site.',
    ),
    p(
      'Everything here is made by hand, one piece at a time, so shipping starts with an honest date rather than a marketing promise.',
    ),
    p('We never tell you a speed. We tell you a date.'),
    p(
      'On every product page you will see the day I expect your piece to reach you, not a vague "3 to 5 days" that quietly resets the moment you write. That date already includes the time I need to finish, dry, frame and pack the work, plus the days the courier takes to your address. If anything changes on my side, I write to you before the date, not after it.',
    ),
    h2('How I pack'),
    p(
      'Paintings travel flat or rolled depending on their size and medium. Framed work is corner-protected, wrapped in glassine so nothing touches the surface, sandwiched between rigid board, and boxed with space on every side. Unframed works on paper are interleaved with acid-free tissue and shipped in a rigid flat mailer or a wide tube. I photograph each parcel before it is sealed, so if a courier damages it we both know exactly what left here.',
    ),
    h2('What shipping costs'),
    p(
      'Shipping within the United States is free — insured for the full price of the painting and tracked from my door to yours. Orders outside the US are quoted individually before you pay.',
    ),
    h2('Where I ship'),
    bullet(
      'Across the United States, from my studio in New Jersey, by USPS or UPS — insured, tracked, and with a tracking link sent by email.',
    ),
    bullet(
      'Outside the US on request — write to me first with your city and country and I will quote the real carriage before you pay. Import duties and taxes in your country are set by your customs office and are paid on arrival; I tell you about them up front.',
    ),
    h2('Two pieces, two parcels'),
    p(
      'If one piece is ready and another is being made, we send two parcels and we pay for the second. We will not hold a finished piece hostage to an unfinished one.',
    ),
    p(
      'You never pay twice for shipping because I chose to make your pieces at different speeds. That is my cost to carry, not yours.',
    ),
    h2('When it arrives'),
    p(
      'Open the box within a couple of days and check the piece against its photographs. If anything is wrong, the returns page tells you exactly what to do and I make it right. Nothing about delivery is designed to catch you out.',
    ),
  ],
});
