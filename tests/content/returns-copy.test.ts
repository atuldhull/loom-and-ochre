import { mapPage } from '@repo/adapter-sanity/mapper';
import { returnsBody } from '@repo/ui';
import { describe, expect, it } from 'vitest';

import { about } from '../../sanity/seed/pages/about';
import { privacy } from '../../sanity/seed/pages/privacy';
import { returns } from '../../sanity/seed/pages/returns';
import { shipping } from '../../sanity/seed/pages/shipping';
import { terms } from '../../sanity/seed/pages/terms';

/**
 * Phase 14g §2.4 — RELEASE-PLAN deviation D4. These are legal assertions, not copy nits.
 *
 *  1. **Returns and shipping say pieces are sold BY ENQUIRY and that nothing is purchased on
 *     this site yet.** A returns policy describing an online purchase a visitor cannot make is
 *     a misleading commercial practice under the Consumer Protection Act 2019 (and the UK CPRs).
 *  2. **Who pays return shipping has ONE source.** The PDP module's `returnsBody()` sentence is
 *     it; the returns page and the About page repeat it rather than stating a friendlier rule.
 *     This test is what "one source" means in practice — the two cannot drift apart silently.
 *  3. **The privacy page states an enquiry retention period.** 14e/14f store `EnquiryMessage`
 *     rows; a stored message with no published retention period is a data-protection gap.
 *
 * Every page is read THROUGH the real 12B mapper (`mapPage`) — the same boundary the storefront
 * reads it through — so a document that would not survive the DM-10 guard fails here first.
 */

const textOf = (page: Parameters<typeof mapPage>[0]): string =>
  JSON.stringify(mapPage(page).bodyPortableText);

/** The ONE published who-pays rule. The window is the Setting's; 14 is the seeded value. */
const WHO_PAYS = returnsBody(14).slice(returnsBody(14).indexOf('I pay the return shipping'));

describe('D4 — the policy pages describe the shop that exists', () => {
  it('given the returns page, then it says plainly that pieces are sold by enquiry and nothing is bought here yet', () => {
    const text = textOf(returns);
    expect(text).toContain('sold by enquiry');
    expect(text).toMatch(/cannot buy anything on this site yet/);
    expect(text).toMatch(/no cart, no checkout/);
  });

  it('given the shipping page, then it says the same thing before it describes any delivery', () => {
    const text = textOf(shipping);
    expect(text).toContain('sold by enquiry');
    // Simple-site buying: enquiry → emailed payment link. The page must still say there is no cart.
    expect(text).toMatch(/no cart on this site/);
  });

  it('given the TERMS page, then it says the same thing and describes no payment flow a visitor cannot reach', () => {
    const text = textOf(terms);
    expect(text).toContain('sold by enquiry');
    expect(text).toMatch(/cannot buy a piece on this site yet/);
    // The terms of sale are the document a visitor is told they are agreeing to; a gateway and
    // a checkout window that do not exist are the same misleading practice as on returns (D4).
    // "no checkout" is the honest sentence and must survive — what must not is a checkout
    // described as something the visitor can reach.
    expect(text).not.toMatch(/gateway/i);
    expect(text).not.toMatch(/checkout window/i);
    expect(text).not.toMatch(/checkout(?!\s+(here|on this site))/i);
  });

  it('given the returns page and the PDP returns module, then who pays return shipping is ONE sentence from ONE source', () => {
    expect(WHO_PAYS).toBe(
      "I pay the return shipping if it arrived damaged or wasn't as described; you pay it if you changed your mind.",
    );
    expect(textOf(returns)).toContain(WHO_PAYS);
  });

  it('given the About page, then its return promise repeats the same rule and does not soften it', () => {
    const text = textOf(about);
    expect(text).toContain(
      "I pay the return shipping if it arrived damaged or wasn't as described",
    );
    // The old unconditional promise is gone: it contradicted the PDP a visitor had just read.
    expect(text).not.toMatch(/and I pay the return shipping\./);
  });

  it('given the damage paragraph, then the studio pays ALWAYS — canon §6.3 / FR-RET-002, not editable', () => {
    const text = textOf(returns);
    expect(text).toContain('Photograph the box and the piece within 48 hours.');
    expect(text).toContain('We pay the return shipping. Every piece is insured.');
  });

  it('given the privacy page, then it states a retention period for enquiries', () => {
    const text = textOf(privacy);
    expect(text).toMatch(/Enquiries[^"]*kept for 24 months/);
    expect(text).toContain('pieces are sold by enquiry');
  });
});
