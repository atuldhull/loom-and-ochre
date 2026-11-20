import { BuyBox, Footer, Header, MenuSheet } from '@repo/ui';
import { render } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';

import { makePdpView, makeVariant } from './pdp/helpers/pdp-view-fixture';

/**
 * GATE 1 (phase 14g §3.1) — THE PURCHASE-AFFORDANCE GATE, AT THE DOM LEVEL.
 *
 * 13b already asserts `curl / | grep -ci "add to cart"` returns 0 for the homepage, in Playwright.
 * §3.1 extends that gate to the PDP and the PLP and adds three more phrases. This file is the
 * unit-level half of that extension: it runs in `pnpm test` on every commit, with no server, no
 * database and no browser, over the components that actually render the buy box and the chrome —
 * so the rule cannot regress quietly between e2e runs. `apps/storefront/e2e/enquiry-only.spec.ts`
 * is the other half, over the real rendered HTML of `/`, the PLP and every PDP state.
 *
 * The rule is D1's, word for word: NOT RENDERED. Not disabled, not `aria-disabled`, not hidden
 * with CSS — not in the DOM, in any state.
 */

/** §3.1's four phrases, plus the two control test-ids the removed components carried. */
const BANNED_PHRASES = ['add to cart', 'add to bag', 'buy now', 'checkout'] as const;

const PDP_STATES: readonly (readonly [string, ReturnType<typeof makePdpView>])[] = [
  [
    'an available one-of-a-kind piece',
    (() => {
      const piece = makeVariant({ quantity: 1, pieceCode: 'LO-P-0001', isSelected: true });
      return makePdpView({
        availabilityType: 'ONE_OF_A_KIND',
        variants: [piece],
        selectedVariant: piece,
      });
    })(),
  ],
  [
    'a stocked limited-batch product',
    makePdpView({
      availabilityType: 'LIMITED_STOCK',
      variants: [makeVariant({ quantity: 8, reservedQuantity: 6, isSelected: true })],
      selectedVariant: makeVariant({ quantity: 8, reservedQuantity: 6, isSelected: true }),
      batchSize: 12,
    }),
  ],
  [
    'a made-to-order product (D7: enquiry-only)',
    makePdpView({
      availabilityType: 'MADE_TO_ORDER',
      variants: [makeVariant({ quantity: 5, isSelected: true })],
      selectedVariant: makeVariant({ quantity: 5, isSelected: true }),
    }),
  ],
  [
    'a pre-order product',
    makePdpView({
      availabilityType: 'PRE_ORDER',
      variants: [makeVariant({ quantity: 8, isSelected: true })],
      selectedVariant: makeVariant({ quantity: 8, isSelected: true }),
    }),
  ],
  [
    'an out-of-stock variant on a live product',
    makePdpView({
      availabilityType: 'LIMITED_STOCK',
      variants: [makeVariant({ quantity: 4, reservedQuantity: 4, isSelected: true })],
      selectedVariant: makeVariant({ quantity: 4, reservedQuantity: 4, isSelected: true }),
    }),
  ],
  [
    'a sold, archived piece',
    makePdpView({
      availabilityType: 'SOLD_ARCHIVED',
      variants: [makeVariant({ quantity: 0 })],
      selectedVariant: null,
      soldAt: new Date(Date.UTC(2026, 2, 15)),
    }),
  ],
];

describe('D1 gate — no purchase affordance is in the DOM in ANY PDP state', () => {
  for (const [name, view] of PDP_STATES) {
    it(`given ${name}, then the buy box carries none of the banned phrases and no purchase control`, () => {
      const { container } = render(<BuyBox view={view} />);
      const html = container.innerHTML.toLowerCase();
      for (const phrase of BANNED_PHRASES) {
        expect(html, `"${phrase}" must not appear in the PDP DOM`).not.toContain(phrase);
      }
      expect(container.querySelectorAll('[data-testid="add-to-cart"]')).toHaveLength(0);
      expect(container.querySelectorAll('[data-testid="quantity-stepper"]')).toHaveLength(0);
      // The one control that IS there, in every state: the enquiry link to the contact page.
      const enquiry = container.querySelector('[data-testid="enquiry-cta"]');
      expect(enquiry?.tagName).toBe('A');
      expect(enquiry?.getAttribute('href')).toBe('/pages/contact?ref=test-print-run');
    });
  }
});

describe('D1 gate — the chrome carries no cart, wishlist or search affordance', () => {
  beforeAll(() => {
    // The header reads `prefers-reduced-motion` on mount (A11Y-200). jsdom has no matchMedia;
    // the stub reports "no preference", which is the branch that renders the most chrome.
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }),
    });
  });

  it('given the header, then there is no /cart link, no /wishlist link and no search control', () => {
    const { container } = render(<Header brandName="PREETISINGHARTS" />);
    const hrefs = [...container.querySelectorAll('a')].map((anchor) => anchor.getAttribute('href'));
    expect(hrefs).not.toContain('/cart');
    expect(hrefs).not.toContain('/wishlist');
    expect(hrefs).not.toContain('/commissions');
    expect(hrefs).not.toContain('/collections');
    // An inert magnifying glass is the same lie in a smaller font (§2.3): there is no search
    // route in M1, so there is no search control.
    const labels = [...container.querySelectorAll('[aria-label]')].map((node) =>
      node.getAttribute('aria-label'),
    );
    expect(labels).not.toContain('Search');
    expect(labels).not.toContain('Cart');
    expect(labels).not.toContain('Wishlist');
  });

  it('given the menu sheet, then no link points at an M4 route', () => {
    const { container } = render(<MenuSheet />);
    const hrefs = [...container.querySelectorAll('a')].map((anchor) => anchor.getAttribute('href'));
    for (const dead of ['/collections', '/commissions', '/trade', '/account', '/wishlist']) {
      expect(hrefs, `the menu sheet must not link to ${dead}`).not.toContain(dead);
    }
  });

  it('given the footer, then no link points at /commissions or /trade', () => {
    const { container } = render(<Footer />);
    const hrefs = [...container.querySelectorAll('a')].map((anchor) => anchor.getAttribute('href'));
    expect(hrefs).not.toContain('/commissions');
    expect(hrefs).not.toContain('/trade');
    // The contact page is the one destination M1 turns on, and the footer still carries it.
    expect(hrefs).toContain('/pages/contact');
  });
});
