import { p, page } from './blocks';

/**
 * `PAGE:contact` — the editorial words above the contact form (phase 14f §2B.1; PRD §5.1.24).
 *
 * WHAT IS HERE, AND WHAT DELIBERATELY IS NOT. This document carries the page's TITLE, its DEK
 * and a short editorial preamble — the words that set the tone. It does NOT carry:
 *
 *   - **the SLA line or the studio hours.** Those are `Setting.enquirySlaLine` and
 *     `Setting.studioHoursLine`, because the acknowledgement EMAIL quotes the same two lines and
 *     a server action must not make a CMS round trip on the write path to render a mail. One
 *     source means the page and the mail can never publish different promises (FLOW-12.6).
 *   - **the form, the topics, the deflection cards or the accessibility line.** `/pages/contact`
 *     is the site's safety valve — every error page routes here — so the parts that make it
 *     WORK must not depend on the CMS being reachable. A Sanity outage costs this page its
 *     preamble and nothing else (§8: degrade, never 500).
 *
 * Real first-person studio copy — no lorem, no "TBD". Placeholder-realistic for the placeholder
 * brand (D3).
 */
export const contact = page({
  slug: 'contact',
  title: 'Write to the studio',
  dek: 'There is one person here and she reads every message herself. No ticket number, no bot, no queue.',
  seoTitle: 'Contact the studio',
  seoDescription:
    'Write to the studio about an order, a return, a commission, trade or anything else. One maker reads every message and replies within one working day.',
  body: [
    p(
      'Most of what people write to me about has an answer already on the site, so I have put those four routes first — following one of them will usually get you an answer faster than I can type it.',
    ),
    p(
      'If none of them fits, the form below reaches me directly. Tell me what you were trying to do and I will pick it up from there. You only have to give me an email address; everything else is optional.',
    ),
  ],
});
