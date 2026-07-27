import { Badge, BADGE_VARIANTS } from '@repo/ui';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

/**
 * FR-DS-062 / FR-DS-063. The vocabulary is closed, and the test is what closes it.
 */
describe('Badge — the closed vocabulary', () => {
  it('given the variant set, when it is enumerated, then it is exactly the eight storefront badges', () => {
    expect([...BADGE_VARIANTS].sort()).toEqual(
      [
        'edition',
        'gift-ready',
        'made-to-order',
        'one-of-one',
        'pre-order',
        'small-batch',
        'sold',
        'verified-purchase',
      ].sort(),
    );
  });

  it('given the variant set, when the banned badges are searched for, then none exists', () => {
    // NN-01, NN-02, NN-10: manufactured demand has no component to hang itself on.
    const banned = [
      'new',
      'sale',
      'bestseller',
      'popular',
      'trending',
      'almost-gone',
      'only-x-left',
    ];
    for (const name of banned) {
      expect(BADGE_VARIANTS).not.toContain(name);
    }
  });

  it('given the variant set, when the admin chrome is searched for, then it is not in it', () => {
    // "Studio Mode" and "Preview" are admin-origin chrome, not storefront badges.
    expect(BADGE_VARIANTS).not.toContain('studio-mode');
    expect(BADGE_VARIANTS).not.toContain('preview');
  });
});

describe('Badge — sentence case in the DOM (FR-DS-013)', () => {
  it('given a badge, when the DOM text is read, then it is sentence case, not ALL CAPS', () => {
    render(<Badge variant="one-of-one">One of one</Badge>);

    const badge = screen.getByText('One of one');
    // The uppercase rendering is `text-transform` in CSS and nowhere else, so the accessible name
    // and the copy-paste result stay readable.
    expect(badge.textContent).toBe('One of one');
    expect(badge.textContent).not.toBe('ONE OF ONE');
  });

  it('given the sold badge, when rendered, then it carries the quiet Graphite class, never a danger one', () => {
    const { container } = render(<Badge variant="sold">Sold</Badge>);

    // FR-DS-006: status.danger is forbidden on anything scarcity-adjacent. Sold is Graphite.
    expect(container.querySelector('.ui-badge--sold')).not.toBeNull();
    expect(container.innerHTML).not.toContain('danger');
  });
});
