import { h2, p, page } from './blocks';

/**
 * /pages/terms — PRD §5.1.50. The variance sentence is verbatim (phase 12D §2.6). Several
 * clauses are gated by open questions — the legal entity (OQ-01) and duties/GST (OQ-02) — so
 * this states what is true today and the report flags them for Aarti to confirm.
 *
 * PHASE 14g / RELEASE-PLAN DEVIATION D4 — the same correction the returns and shipping pages
 * carry. M1 is enquiry-only: there is no cart, no checkout and no account, so this page opened
 * by describing a payment flow ("the gateway's own secure page", "the checkout window shown to
 * you") that NO VISITOR CAN REACH. Terms of sale are the sharpest place for that to be wrong —
 * it is the document a visitor is told they are agreeing to — and a contract describing a
 * purchase that cannot be made is a misleading commercial practice under the Consumer
 * Protection Act 2019 (and the UK CPRs), exactly as on returns and shipping. The payment
 * clause now describes what actually happens: we agree it in the enquiry, before any money
 * moves. The gateway sentences return with the cart in phase 17 (M2).
 */
export const terms = page({
  slug: 'terms',
  title: 'Terms',
  dek: 'The short, plain agreement between you and the studio when you buy a piece from me.',
  seoTitle: 'Terms',
  seoDescription:
    'The terms of sale: that pieces are sold by enquiry, what you are buying, that each piece is handmade and unique, pricing, payment, delivery and your rights.',
  body: [
    p(
      'Before anything else: you cannot buy a piece on this site yet. Every piece is sold by enquiry — you write to me, I answer from the studio, and we agree the piece, the price and the delivery between us. There is no cart and no checkout here today, so nothing below happens until we have spoken.',
    ),
    p(
      'These are the terms you agree to when you buy from this studio. They are deliberately short and written in plain language, because a contract you cannot read is not a fair one.',
    ),
    h2('What you are buying'),
    p('Every piece is made by hand and is not identical to the photograph.'),
    p(
      'The photographs are taken carefully, in daylight, on a colour-managed screen, with no filter and no grading — but a handmade object has a grain, a weight and small honest variations that a screen cannot fully carry. That difference is the mark of a real thing made by a person, not a defect. Where a piece is one of one, that is stated plainly and it is true: once it sells, it is gone.',
    ),
    h2('Price and payment'),
    p(
      'Prices are in US dollars. New Jersey sales tax is added for deliveries to New Jersey addresses, and any tax and the shipping cost are shown before you pay — nothing is added at the last step. Because pieces are sold by enquiry, we agree the price and how you pay it in writing before any money moves — I tell you the whole figure, including carriage, before you commit to anything. The piece is yours once that payment has cleared, and nothing is held for you before then.',
    ),
    h2('Delivery and risk'),
    p(
      'I promise a date, not a speed, and the piece is insured until it reaches you. Risk passes to you on delivery. If a courier damages a piece in transit, that is covered — see the returns page for exactly how.',
    ),
    h2('Your rights'),
    p(
      'Nothing in these terms takes away a right you have under consumer law. You can return most pieces within the window stated on the returns page, and the exceptions — seconds sold as-is, commissions and personalised work — are named there and shown to you before you buy. If anything here is ever unclear, write to me and I will explain it in person.',
    ),
    h2('Copyright'),
    p(
      'You own the painting you buy. The artist keeps the copyright in the image, so it may not be reproduced, printed or sold as copies without written permission — ask, and I am usually glad to say yes to a personal use.',
    ),
    h2('Governing law'),
    p(
      'These terms are governed by the laws of the State of New Jersey and the United States. Nothing here limits a right you have under the consumer law of the state where you live.',
    ),
    h2('The studio'),
    p(
      'This shop is run by a single maker. When you write to the studio you reach the person who made your piece, not a call centre, and the same person stands behind everything sold here.',
    ),
  ],
});
