import { bullet, h2, p, page } from './blocks';

/**
 * /pages/gpsr — PRD §5.1.54. This is the general product-safety statement (the WORDS). The EU
 * "responsible person" section — the OQ-04 branch — is appended by the route from the
 * `euResponsiblePerson` Setting at render, so NO name or address is hard-coded here or anywhere
 * in the repo (phase 12D §2.6, AC 9). The seed does not, and must not, name a representative.
 */
export const gpsr = page({
  slug: 'gpsr',
  title: 'Product safety',
  dek: 'What these pieces are, what they are not, and how to raise a safety concern — written to meet the EU General Product Safety Regulation.',
  seoTitle: 'Product safety',
  seoDescription:
    'Product-safety information for the studio under the EU General Product Safety Regulation: what each piece is, safe handling, and how to report a concern.',
  body: [
    p(
      'This page exists because the European Union’s General Product Safety Regulation asks every seller to be clear about what they sell and how to reach them about safety. Here is that, plainly.',
    ),
    h2('What you are buying'),
    p(
      'Everything here is original hand-made art — paintings and works on paper, made by one maker using traditional folk-art techniques. These are decorative objects meant to be hung and looked at. They are not toys, and they are not intended for children to play with. Some carry small parts, fixings or hanging hardware, and framed works contain glass or a rigid backing.',
    ),
    h2('Handling it safely'),
    bullet(
      'Hang framed work on a fixing rated for its weight; the weight is listed on each product page.',
    ),
    bullet('Keep small fixings and hanging hardware away from young children and pets.'),
    bullet(
      'Natural pigments, paper and wood can be marked by strong sunlight and damp — hang away from direct sun and humidity to keep the colour true.',
    ),
    p(
      'Each piece ships with the maker and the materials named, so you always know what is in the object on your wall and who made it.',
    ),
    h2('Reporting a safety concern'),
    p(
      'If you believe a piece I sent you is unsafe in any way, write to me straight away — my contact details are on the contact page — and tell me what happened. I answer within one working day, I will ask for photographs, and I will replace, repair, refund or recall as the situation needs. Safety is never a place where I ask you to prove yourself first.',
    ),
    p(
      'Where the law requires an identified responsible person for sales into the European Union, that information is set out directly below and is kept up to date by the studio.',
    ),
  ],
});
