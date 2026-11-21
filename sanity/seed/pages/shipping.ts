import { h2, p, page } from './blocks';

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
  dek: 'How your painting gets from my studio in New Jersey to your wall.',
  seoTitle: 'Shipping',
  seoDescription:
    'Free, insured, tracked shipping within the United States. How paintings are packed, when they ship, and how orders outside the US work.',
  body: [
    p(
      'Every piece is sold by enquiry. How buying works: press “Enquire” on a painting, I confirm it is available and email you a secure payment link, and once it is paid the painting ships within three working days. There is no cart on this site.',
    ),
    h2('What shipping costs'),
    p(
      'Shipping within the United States is free — insured for the full price of the painting and tracked from my door to yours.',
    ),
    h2('When it arrives'),
    p(
      'Each painting’s page shows the date it ships and the dates it should reach you. Most US deliveries take 3 to 7 days after shipping. You get a tracking link by email the day it leaves.',
    ),
    h2('How I pack'),
    p(
      'Works on paper are interleaved with acid-free tissue and sent in a rigid flat mailer or a wide tube. Framed work is corner-protected, wrapped in glassine and boxed between rigid board. I photograph each parcel before it is sealed, so if a courier damages it we both know exactly what left here.',
    ),
    h2('Outside the US'),
    p(
      'Write to me first with your city and country and I will quote the real shipping cost before you pay. Import duties and taxes in your country are set by your customs office and paid on arrival; I tell you about them up front.',
    ),
    h2('When you open the box'),
    p(
      'Check the painting against its photographs within a couple of days. If anything is wrong, the returns page tells you exactly what to do and I make it right.',
    ),
  ],
});
