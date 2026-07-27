import { JournalProductBlock, JournalProductBlockCaption } from '@repo/ui';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

/**
 * Phase 14c §2C — the Journal Post product block presentation, rendered to static markup (no DB,
 * no browser). Proves the three states, and the ONE rule that binds them all: there is NO
 * Add-to-cart control in ANY state (AC 4 — there is no cart until phase 17).
 */

const IMAGE = {
  src: 'https://res.cloudinary.com/unconfigured/image/upload/seed/tree.jpg',
  srcSet: null,
  sizes: null,
  alt: 'A Tree of Life painted in ochre on handmade paper.',
  width: 1200,
  height: 1500,
} as const;

const BASE = {
  href: '/products/tree-of-life-giclee-no-3',
  title: 'Tree of Life Giclée, No. 3',
  image: IMAGE,
  price: '₹11,500',
  slug: 'tree-of-life-giclee-no-3',
  whatsappNumber: null,
} as const;

describe('JournalProductBlock — live', () => {
  const html = renderToStaticMarkup(
    <JournalProductBlock
      {...BASE}
      badge="One of one"
      availabilityType="ONE_OF_A_KIND"
      isSold={false}
      soldLine={null}
    />,
  );

  it('shows the live price and links to the PDP with a plain "See this piece" affordance', () => {
    expect(html).toContain('₹11,500');
    expect(html).toContain('href="/products/tree-of-life-giclee-no-3"');
    expect(html).toContain('See this piece');
  });

  it('has NO Add-to-cart control, no scrim and no sold announcement', () => {
    expect(html).not.toMatch(/add to cart/i);
    expect(html).not.toContain('ui-journal-product__scrim');
    expect(html).not.toContain('ui-journal-product--sold');
    // The struck-price class is only for sold — a live price is never struck.
    expect(html).not.toContain('ui-price--struck');
  });
});

describe('JournalProductBlock — sold (canon §5.2)', () => {
  const html = renderToStaticMarkup(
    <JournalProductBlock
      {...BASE}
      badge="Sold"
      availabilityType="SOLD_ARCHIVED"
      isSold
      soldLine="This one found a home in June 2026."
    />,
  );

  it('renders the quiet scrim, the visually-hidden "Sold.", and the STILL-visible struck price', () => {
    expect(html).toContain('ui-journal-product__scrim');
    expect(html).toContain('ui-visually-hidden');
    expect(html).toContain('Sold.');
    // The price is struck but still on the page — hiding it reads as evasive (canon §5.2).
    expect(html).toContain('ui-price--struck');
    expect(html).toContain('₹11,500');
    // Never red, never a stamp: the scrim is the sold token, not the danger colour.
    expect(html).not.toContain('color-status-danger');
  });

  it('renders the found-a-home line and ONE enquiry CTA to the contact page — no dead commission/waitlist route (D1)', () => {
    expect(html).toContain('This one found a home in June 2026.');
    expect(html).toContain('Enquire about this piece');
    expect(html).toContain('href="/pages/contact?ref=tree-of-life-giclee-no-3"');
    // The dead M4 routes are gone.
    expect(html).not.toContain('/commissions/request');
    expect(html).not.toContain('/waitlist');
    // Still links through to the LIVE sold PDP.
    expect(html).toContain('href="/products/tree-of-life-giclee-no-3"');
  });

  it('given a whatsapp number, then the sold enquiry CTA also carries a wa.me link built from the Setting', () => {
    const withWhatsapp = renderToStaticMarkup(
      <JournalProductBlock
        {...BASE}
        whatsappNumber="919876543210"
        badge="Sold"
        availabilityType="SOLD_ARCHIVED"
        isSold
        soldLine="This one found a home in June 2026."
      />,
    );
    expect(withWhatsapp).toContain('href="https://wa.me/919876543210?text=');
  });

  it('has NO Add-to-cart control in the sold state either (AC 4)', () => {
    expect(html).not.toMatch(/add to cart/i);
  });
});

describe('JournalProductBlockCaption — the degraded caption (AC 3)', () => {
  const html = renderToStaticMarkup(<JournalProductBlockCaption />);

  it('is a quiet one-liner, never a price, never a broken card', () => {
    expect(html).toContain('This piece is no longer listed.');
    expect(html).not.toContain('₹');
    expect(html).not.toMatch(/add to cart/i);
    expect(html).not.toContain('<img');
  });
});
