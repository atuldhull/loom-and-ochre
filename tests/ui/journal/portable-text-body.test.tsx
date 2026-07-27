import { PortableTextRenderer, type PortableTextResolvers } from '@repo/ui';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

/**
 * Phase 14b §6 — the Journal Post body.
 *
 * The journal body is the SHARED `PortableTextRenderer` (12D), reused verbatim — not a forked
 * `PortableTextBody` (the codebase's never-fork contract; the phase named a component that already
 * exists). The journal-specific behaviour lives in the RESOLVERS the route supplies, which this test
 * pins:
 *
 *  - `renderImageBlock` → a full-bleed `<img>` that ALWAYS carries `width`/`height` (AC 5, CLS 0.00);
 *  - `renderProductBlock` → NOTHING this sub-phase (14c makes it live) — exactly like an unrecognised
 *    block, and it must not throw or remove the paragraphs around it (AC 3).
 *
 * Given a body with a `block` (paragraph + H2 + H3), an `imageBlock`, a `pullQuote`, a `productBlock`
 * and an UNKNOWN type: the known blocks render, the productBlock and the unknown type render nothing,
 * heading levels are never skipped, and nothing throws.
 */

// The route's resolvers, faithfully: the image always emits width/height; the product renders nothing.
const journalResolvers: PortableTextResolvers = {
  renderImageBlock: ({ mediaId, altText }) => (
    <img data-media-id={mediaId} alt={altText} width={1280} height={853} />
  ),
  renderProductBlock: () => null,
};

const BODY = [
  { _type: 'block', style: 'normal', children: [{ _type: 'span', text: 'A first paragraph.' }] },
  { _type: 'block', style: 'h2', children: [{ _type: 'span', text: 'A section heading' }] },
  { _type: 'block', style: 'h3', children: [{ _type: 'span', text: 'A sub heading' }] },
  {
    _type: 'imageBlock',
    mediaId: 'seed/journal/one',
    altText: 'A muller grinding ochre on a glass slab.',
  },
  {
    _type: 'pullQuote',
    quote: 'A colour you grind yourself behaves differently.',
    attribution: 'X',
  },
  { _type: 'productBlock', productId: 'prod-123' },
  { _type: 'mysteryBlock', note: 'unknown to the closed renderer' },
  { _type: 'block', style: 'normal', children: [{ _type: 'span', text: 'A closing paragraph.' }] },
];

function render() {
  return renderToStaticMarkup(<PortableTextRenderer blocks={BODY} resolvers={journalResolvers} />);
}

describe('Journal Post body (PortableTextRenderer + journal resolvers) — phase 14b §6', () => {
  it('renders without throwing', () => {
    expect(() => render()).not.toThrow();
  });

  it('renders the known blocks: both paragraphs, the image and the pull quote', () => {
    const html = render();
    expect(html).toContain('A first paragraph.');
    expect(html).toContain('A closing paragraph.');
    expect(html).toContain('A muller grinding ochre on a glass slab.');
    expect(html).toContain('A colour you grind yourself behaves differently.');
  });

  it('maps heading levels faithfully and never skips one (H2 then H3)', () => {
    const html = render();
    expect(html).toContain('<h2');
    expect(html).toContain('A section heading');
    expect(html).toContain('<h3');
    expect(html).toContain('A sub heading');
    // The renderer emits no <h1> — the page owns the single H1.
    expect(html).not.toContain('<h1');
  });

  it('always sets width and height on a body image (CLS 0.00 reservation)', () => {
    const html = render();
    expect(html).toMatch(
      /<img[^>]*width="1280"[^>]*height="853"|<img[^>]*height="853"[^>]*width="1280"/,
    );
  });

  it('renders NOTHING for a productBlock this sub-phase (14c makes it live)', () => {
    const html = render();
    // The productId never reaches the DOM — no live product read, no placeholder, no skeleton.
    expect(html).not.toContain('prod-123');
  });

  it('renders NOTHING for an unrecognised block type', () => {
    const html = render();
    expect(html).not.toContain('unknown to the closed renderer');
  });
});
