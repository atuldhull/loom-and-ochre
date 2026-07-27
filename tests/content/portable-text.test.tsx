import { PortableTextRenderer, type PortableTextResolvers } from '@repo/ui';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

/**
 * Phase 12D §6 — the server-rendered Portable Text renderer (§2.2).
 *
 * The renderer renders exactly the four block types 12A defined and nothing else; an
 * UNKNOWN block type renders nothing and must not throw (a bad document degrades a
 * paragraph, never the page); an `imageBlock` with empty `altText` is OMITTED, never
 * rendered empty (rule 5); heading levels never skip (an `h1` style is clamped to H2 —
 * the page owns the only H1).
 */

function stubResolvers(calls?: { image: number; product: number }): PortableTextResolvers {
  return {
    renderImageBlock: ({ mediaId, altText }) => {
      if (calls) calls.image += 1;
      return <img data-media-id={mediaId} alt={altText} />;
    },
    renderProductBlock: ({ productId }) => {
      if (calls) calls.product += 1;
      return <div data-product-id={productId}>product-block-hole</div>;
    },
  };
}

function render(blocks: readonly Record<string, unknown>[]): string {
  return renderToStaticMarkup(
    <PortableTextRenderer
      blocks={blocks as Parameters<typeof PortableTextRenderer>[0]['blocks']}
      resolvers={stubResolvers()}
    />,
  );
}

const span = (text: string) => ({ _type: 'span', text, marks: [] });
const p = (text: string) => ({
  _type: 'block',
  style: 'normal',
  markDefs: [],
  children: [span(text)],
});
const h = (style: string, text: string) => ({
  _type: 'block',
  style,
  markDefs: [],
  children: [span(text)],
});

describe('PortableTextRenderer (phase 12D §2.2)', () => {
  it('given the four 12A block types, when rendered, then all four appear', () => {
    const html = renderToStaticMarkup(
      <PortableTextRenderer
        blocks={
          [
            p('A paragraph of policy copy.'),
            h('h2', 'A section heading'),
            {
              _type: 'imageBlock',
              mediaId: 'studio/brush',
              altText: 'A worn squirrel-hair brush.',
            },
            { _type: 'productBlock', productId: '0197a2ce-0000-7000-8000-000000000001' },
            { _type: 'pullQuote', quote: 'We tell you a date.', attribution: 'The studio' },
          ] as Parameters<typeof PortableTextRenderer>[0]['blocks']
        }
        resolvers={stubResolvers()}
      />,
    );
    expect(html).toContain('A paragraph of policy copy.');
    expect(html).toContain('<h2');
    expect(html).toContain('A section heading');
    expect(html).toContain('data-media-id="studio/brush"');
    expect(html).toContain('alt="A worn squirrel-hair brush."');
    expect(html).toContain('product-block-hole');
    expect(html).toContain('<blockquote');
    expect(html).toContain('We tell you a date.');
    expect(html).toContain('The studio');
  });

  it('given an UNKNOWN block type, when rendered, then it renders nothing and does not throw', () => {
    const blocks = [
      p('Before the stranger.'),
      { _type: 'videoEmbed', url: 'https://example.com/clip.mp4' },
      { _type: 'block-of-nonsense' },
      42 as unknown as Record<string, unknown>, // not even an object — still must not throw
      p('After the stranger.'),
    ];
    let html = '';
    expect(() => {
      html = render(blocks);
    }).not.toThrow();
    expect(html).toContain('Before the stranger.');
    expect(html).toContain('After the stranger.');
    expect(html).not.toContain('videoEmbed');
    expect(html).not.toContain('example.com');
  });

  it('given an imageBlock with EMPTY altText, when rendered, then it is omitted, never rendered empty (rule 5)', () => {
    const calls = { image: 0, product: 0 };
    const html = renderToStaticMarkup(
      <PortableTextRenderer
        blocks={
          [
            { _type: 'imageBlock', mediaId: 'studio/no-alt', altText: '' },
            { _type: 'imageBlock', mediaId: 'studio/ws-alt', altText: '   ' },
            { _type: 'imageBlock', mediaId: 'studio/missing-alt' },
            p('The copy still renders.'),
          ] as Parameters<typeof PortableTextRenderer>[0]['blocks']
        }
        resolvers={stubResolvers(calls)}
      />,
    );
    expect(calls.image).toBe(0); // the resolver is never even called
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<figure');
    expect(html).toContain('The copy still renders.');
  });

  it('given heading styles h1/h2/h3/h4, when rendered, then levels never skip and there is never a second H1', () => {
    const html = render([
      h('h1', 'A stray H1 from the editor'),
      h('h2', 'Section'),
      h('h3', 'Subsection'),
      h('h4', 'Fine print'),
    ]);
    // The page owns the single H1 — a document `h1` style is clamped to H2 (§2.2).
    expect(html).not.toContain('<h1');
    expect(html).toContain('<h2');
    expect(html).toContain('A stray H1 from the editor');
    expect(html).toContain('<h3');
    expect(html).toContain('<h4');
    // No skipped level: h2 before h3 before h4 in source order.
    expect(html.indexOf('<h2')).toBeLessThan(html.indexOf('<h3'));
    expect(html.indexOf('<h3')).toBeLessThan(html.indexOf('<h4'));
  });

  it('given consecutive bullet items, when rendered, then they group into ONE real <ul>', () => {
    const bullet = (text: string) => ({
      _type: 'block',
      style: 'normal',
      listItem: 'bullet',
      level: 1,
      markDefs: [],
      children: [span(text)],
    });
    const html = render([p('Intro.'), bullet('First.'), bullet('Second.'), p('Outro.')]);
    expect(html.match(/<ul/g)).toHaveLength(1);
    expect(html.match(/<li/g)).toHaveLength(2);
  });

  it('given a link markDef with an unsafe scheme, when rendered, then the text renders without the anchor', () => {
    const html = render([
      {
        _type: 'block',
        style: 'normal',
        markDefs: [{ _key: 'l1', _type: 'link', href: 'javascript:alert(1)' }],
        children: [{ _type: 'span', text: 'a poisoned link', marks: ['l1'] }],
      },
    ]);
    expect(html).toContain('a poisoned link');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('<a ');
  });
});
