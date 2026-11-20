import { bullet, h2, p, page } from './blocks';

/**
 * /pages/privacy — PRD §5.1.49. No verbatim clause is specified; this is a real, honest
 * policy. The processors named are the honest vendors in `_context.md` §3. No pre-ticked
 * anything; Reject-All is exactly as easy as Accept-All (rule 6). Some specifics are gated by
 * open questions (the legal entity, OQ-01) — this states what is true today and the report
 * flags the rest for Aarti.
 *
 * PHASE 14g / RELEASE-PLAN DEVIATION D4: 14e/14f store `EnquiryMessage` rows, so the page now
 * names what an enquiry contains, its lawful basis, and a STATED RETENTION PERIOD of 24 months.
 * A stored message with no published retention period is a GDPR/DPDP gap, not a copy nit.
 */
export const privacy = page({
  slug: 'privacy',
  title: 'Privacy',
  dek: 'What I collect, why, who helps me handle it, and how to make me stop. In plain words, because a privacy policy you cannot read protects no one.',
  seoTitle: 'Privacy',
  seoDescription:
    'What data the studio collects, the lawful basis, the processors involved, how long it is kept, and how to exercise your rights.',
  body: [
    p(
      'I run a small studio, not an advertising business, so I collect the least I can get away with and I never sell it. This page tells you exactly what that means.',
    ),
    h2('What I collect, and why'),
    bullet(
      'Your order details — name, delivery and billing address, email, and what you bought — so I can make, send and support your purchase. The lawful basis is performing our contract.',
    ),
    bullet(
      'Your enquiry — your name, your email, the piece you were looking at and whatever you wrote to me — so I can answer you. This is how the shop works today: pieces are sold by enquiry, not through a checkout. The lawful basis is taking steps at your request before a contract.',
    ),
    bullet(
      'Your email, if you ask me to tell you when something is available, so I can. The lawful basis is your consent, and you can withdraw it in one click from any email.',
    ),
    bullet(
      'Basic, privacy-first analytics about which pages are visited, so I can see what works. Session recordings mask every input, and I never see what you type. The lawful basis is my legitimate interest in a site that functions.',
    ),
    p(
      'I do not run advertising trackers, I do not build a profile of you to sell, and I never see your full card number — payment happens on the gateway’s own secure page, not on mine.',
    ),
    h2('Who helps me handle it'),
    p(
      'A one-person studio cannot host, email and take payment alone, so a short list of trusted processors act on my instructions and nothing more: a card-payment provider and PayPal take payment; Resend sends order and account email; Cloudinary stores the photographs; a database and hosting provider keep the site running; and a privacy-first analytics tool measures traffic. Each is bound by a data-processing agreement and may use your data only to do the job I hired them for.',
    ),
    h2('How long I keep it'),
    p(
      'Enquiries — your message and the details you sent with it — are kept for 24 months from the day you write, then deleted. Two years is long enough to remember a conversation about a piece you might still want, and short enough that nothing lingers without a reason. Ask me to delete yours sooner and I will.',
    ),
    p(
      'Order records are kept as long as tax and consumer law require, then deleted. Marketing consent is kept until you withdraw it. Analytics is short-lived and never tied to your name.',
    ),
    h2('Your rights, and how to use them'),
    p(
      'You can ask me for a copy of your data, ask me to correct it, ask me to delete it, or object to a use of it. Write to me and I answer within one working day and act within the statutory deadline. Consent is never pre-ticked, and turning something off is exactly as easy as turning it on.',
    ),
    h2('If you live in California or another US state with a privacy law'),
    p(
      'You have the right to know what personal information I collect, to see it, to correct it, to have it deleted, and to opt out of its sale or sharing. I do not sell your personal information and I do not share it for advertising, so there is nothing to opt out of — but if your browser sends a Global Privacy Control signal, I treat it as that request anyway. Using any of these rights never changes the price or service you get.',
    ),
  ],
});
