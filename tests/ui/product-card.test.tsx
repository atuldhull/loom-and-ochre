import type { ProductCardView } from '@repo/core';
import { ProductCard, type ProductCardMedia } from '@repo/ui';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

/**
 * The Product Card (phase 07c §2.1, PRD §6.14) — rendering only, driven by a
 * `ProductCardView` FIXTURE. The badge copy, the price strings and the compare-at suppression
 * are 7A/7B logic and are deliberately NOT re-tested here (§6: "do not re-test core/catalog").
 */

const media: ProductCardMedia = {
  src: 'https://example.test/hero-640',
  srcSet: 'https://example.test/hero-320 320w, https://example.test/hero-640 640w',
  sizes: '(min-width: 1024px) 33vw, 50vw',
  alt: 'A tree of life in ochre on indigo-washed handmade paper.',
  width: 1600,
  height: 2000,
};

function view(overrides: Partial<ProductCardView> = {}): ProductCardView {
  return {
    id: '0198d2f0-0000-7000-8000-000000000001',
    slug: 'tree-of-life-at-dawn',
    title: 'Tree of Life at Dawn',
    subtitle: 'Natural pigment on handmade paper',
    price: '₹18,000',
    compareAtPrice: null,
    badge: 'One of one',
    availabilityType: 'ONE_OF_A_KIND',
    isSold: false,
    primaryImage: {
      cloudinaryPublicId: 'seed/tree-of-life-at-dawn/hero',
      altText: media.alt,
      width: 1600,
      height: 2000,
      dominantHex: null,
    },
    hoverImage: null,
    ...overrides,
  };
}

describe('ProductCard — the one link and its accessible name', () => {
  it('given a card, when rendered, then the whole card is ONE <a> to /products/{slug} named by the full title', () => {
    render(<ProductCard view={view()} primary={media} hoverSrc={null} index={0} />);

    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', '/products/tree-of-life-at-dawn');
    expect(links[0]).toHaveAccessibleName('Tree of Life at Dawn');
  });

  it('given the wishlist slot (§2.1), when rendered, then it is an empty div — no button, no heart, no aria-label', () => {
    const { container } = render(
      <ProductCard view={view()} primary={media} hoverSrc={null} index={0} />,
    );

    const slot = container.querySelector('.card-actions');
    expect(slot).not.toBeNull();
    expect(slot).toBeEmptyDOMElement();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(container.querySelector('[aria-label*="wishlist" i]')).toBeNull();
  });
});

describe('ProductCard — the image contract (CLS 0, §18.3)', () => {
  it('given any card, when rendered, then the <img> carries width, height and the real alt text', () => {
    render(<ProductCard view={view()} primary={media} hoverSrc={null} index={7} />);

    const img = screen.getByRole('img');
    expect(img).toHaveAttribute('width', '1600');
    expect(img).toHaveAttribute('height', '2000');
    expect(img).toHaveAttribute('alt', media.alt);
  });

  it('given card 1 (index 0), when rendered, then it is eager with fetchpriority="high" and NOT async-decoded', () => {
    render(<ProductCard view={view()} primary={media} hoverSrc={null} index={0} />);

    const img = screen.getByRole('img');
    expect(img).toHaveAttribute('loading', 'eager');
    expect(img).toHaveAttribute('fetchpriority', 'high');
    expect(img).not.toHaveAttribute('decoding');
  });

  it('given card 5 (index 4), when rendered, then it is lazy, async-decoded, and not prioritised', () => {
    render(<ProductCard view={view()} primary={media} hoverSrc={null} index={4} />);

    const img = screen.getByRole('img');
    expect(img).toHaveAttribute('loading', 'lazy');
    expect(img).toHaveAttribute('decoding', 'async');
    expect(img).not.toHaveAttribute('fetchpriority');
  });
});

describe('ProductCard — hover swap (§2.1)', () => {
  it('given a hover image, when rendered, then the hover layer is a lazy decorative image of that URL', () => {
    const { container } = render(
      <ProductCard
        view={view()}
        primary={media}
        hoverSrc="https://example.test/texture-828"
        index={0}
      />,
    );

    const hover = container.querySelector('.ui-product-card__hover');
    expect(hover).not.toBeNull();
    // A real lazy, DECORATIVE <img> through ImageFrame (alt="" + role="presentation"). An inline
    // custom property — the old mechanism — is dropped by the public CSP.
    expect(hover?.tagName).toBe('IMG');
    expect(hover).toHaveAttribute('role', 'presentation');
    expect(hover).toHaveAttribute('src', 'https://example.test/texture-828');
    expect(hover).toHaveAttribute('loading', 'lazy');
    expect(hover).toHaveAttribute('alt', '');
  });

  it('given a ONE-image card, when rendered, then NO hover layer exists — no swap, no flicker', () => {
    const { container } = render(
      <ProductCard view={view()} primary={media} hoverSrc={null} index={0} />,
    );

    expect(container.querySelector('.ui-product-card__hover')).toBeNull();
  });
});

describe('ProductCard — badge, subtitle, price rendering', () => {
  it('given a badge string, when rendered, then exactly one badge shows it verbatim', () => {
    const { container } = render(
      <ProductCard
        view={view({
          badge: 'Small batch · 4 of 12 remaining',
          availabilityType: 'LIMITED_STOCK',
        })}
        primary={media}
        hoverSrc={null}
        index={0}
      />,
    );

    const badges = container.querySelectorAll('.ui-badge');
    expect(badges).toHaveLength(1);
    expect(badges[0]).toHaveTextContent('Small batch · 4 of 12 remaining');
  });

  it('given a null badge (the 9-of-12 case), when rendered, then no badge exists at all', () => {
    const { container } = render(
      <ProductCard
        view={view({ badge: null, availabilityType: 'LIMITED_STOCK' })}
        primary={media}
        hoverSrc={null}
        index={0}
      />,
    );

    expect(container.querySelector('.ui-badge')).toBeNull();
  });

  it('given a blank subtitle, when rendered, then the subtitle row is omitted entirely', () => {
    const { container } = render(
      <ProductCard view={view({ subtitle: null })} primary={media} hoverSrc={null} index={0} />,
    );

    expect(container.querySelector('.ui-product-card__subtitle')).toBeNull();
  });

  it('given a compareAt string from 7B, when rendered, then it is struck AFTER the live price — and never computed here', () => {
    const { container } = render(
      <ProductCard
        view={view({ price: '₹3,200', compareAtPrice: '₹4,000' })}
        primary={media}
        hoverSrc={null}
        index={0}
      />,
    );

    const row = container.querySelector('.ui-product-card__price-row');
    expect(row?.textContent).toBe('₹3,200₹4,000');
    const struck = container.querySelector('s.ui-product-card__compare-at');
    expect(struck).toHaveTextContent('₹4,000');
    // No percentage, no "SAVE" flash (NN-01).
    expect(row?.textContent).not.toMatch(/%|save/i);
  });

  it('given compareAtPrice null, when rendered, then nothing struck renders beside the price', () => {
    const { container } = render(
      <ProductCard view={view()} primary={media} hoverSrc={null} index={0} />,
    );

    expect(container.querySelector('.ui-product-card__compare-at')).toBeNull();
  });
});

describe('ProductCard — the Sold treatment (canon §5.2)', () => {
  it('given a SOLD_ARCHIVED card, when rendered, then scrim + quiet Sold badge + struck-but-visible price', () => {
    const { container } = render(
      <ProductCard
        view={view({
          availabilityType: 'SOLD_ARCHIVED',
          isSold: true,
          badge: 'Sold',
          price: '₹26,000',
        })}
        primary={media}
        hoverSrc={null}
        index={0}
      />,
    );

    expect(container.querySelector('.ui-product-card__scrim')).not.toBeNull();
    const badge = container.querySelector('.ui-badge');
    expect(badge).toHaveClass('ui-badge--sold');
    expect(badge).toHaveTextContent('Sold');
    const price = container.querySelector('.ui-price');
    expect(price).toHaveClass('ui-price--struck');
    expect(price).toHaveTextContent('₹26,000');
  });

  it('given no photograph yet, when rendered, then the designed placeholder is the card (15e)', () => {
    // The whole launch catalogue is in this state until the owner uploads her photographs: no
    // broken-image icon, no <img> with a dead src, no alt text spilling across the tile — and
    // the 4:5 box is still reserved by the frame.
    const { container } = render(
      <ProductCard view={view()} primary={null} hoverSrc={null} index={0} />,
    );

    expect(container.querySelectorAll('img')).toHaveLength(0);
    expect(container.querySelector('svg.ui-image-frame__motif')).not.toBeNull();
    expect(container.querySelector('.ui-image-frame.ui-product-card__frame')).not.toBeNull();
    // The card still reads as a card: the title and the price are unaffected.
    expect(container.querySelector('.ui-product-card__title')).toHaveTextContent(
      'Tree of Life at Dawn',
    );
  });

  it('given two different pieces with no photograph, then their motifs differ (AC 1b)', () => {
    const first = render(
      <ProductCard
        view={view({ id: '0198d2f0-0000-7000-8000-00000000000a' })}
        primary={null}
        hoverSrc={null}
        index={0}
      />,
    );
    const second = render(
      <ProductCard
        view={view({ id: '0198d2f0-0000-7000-8000-00000000000b' })}
        primary={null}
        hoverSrc={null}
        index={1}
      />,
    );
    expect(first.container.querySelector('svg')?.outerHTML).not.toBe(
      second.container.querySelector('svg')?.outerHTML,
    );
  });

  it('given a live card, when rendered, then there is no scrim', () => {
    const { container } = render(
      <ProductCard view={view()} primary={media} hoverSrc={null} index={0} />,
    );

    expect(container.querySelector('.ui-product-card__scrim')).toBeNull();
  });
});
