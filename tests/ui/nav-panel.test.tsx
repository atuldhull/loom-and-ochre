import { CATEGORY_TREE, NavPanel } from '@repo/ui';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

/**
 * FR-DS-086. The `Shop` disclosure opens on CLICK and never on hover.
 *
 * This is not a preference. A hover-opened panel is the WCAG 1.4.13 trap the PRD rejects by name,
 * and it is unusable on touch — which is 92% of Meera's sessions. The first test below is the one
 * that stops a future "small UX improvement" from reintroducing it.
 */
describe('NavPanel — FR-DS-086', () => {
  it('given the Shop trigger, when the pointer merely hovers it, then the panel does NOT open', async () => {
    const user = userEvent.setup();
    render(<NavPanel />);

    const trigger = screen.getByRole('button', { name: /shop/i });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    await user.hover(trigger);

    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('link', { name: 'Tree of Life & Nature' })).not.toBeInTheDocument();
  });

  it('given the Shop trigger, when it is clicked, then the panel opens', async () => {
    const user = userEvent.setup();
    render(<NavPanel />);

    const trigger = screen.getByRole('button', { name: /shop/i });
    await user.click(trigger);

    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('link', { name: 'Tree of Life & Nature' })).toBeInTheDocument();
  });

  it('given an open panel, when Escape is pressed, then it closes and focus returns to the trigger', async () => {
    const user = userEvent.setup();
    render(<NavPanel />);

    const trigger = screen.getByRole('button', { name: /shop/i });
    await user.click(trigger);
    await user.keyboard('{Escape}');

    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveFocus();
  });

  it('given an open panel, when it is open, then it is a disclosure and NOT a dialog', async () => {
    const user = userEvent.setup();
    render(<NavPanel />);

    await user.click(screen.getByRole('button', { name: /shop/i }));

    // Focus is not trapped, because this is not a dialog (FR-DS-086). No role, no aria-modal.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.querySelector('[aria-modal]')).toBeNull();
  });

  it('given an open panel, when focus leaves it, then the panel closes and focus is NOT stolen back', async () => {
    const user = userEvent.setup();
    render(
      <div>
        <NavPanel />
        <button type="button">Somewhere else</button>
      </div>,
    );

    const trigger = screen.getByRole('button', { name: /shop/i });
    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');

    const elsewhere = screen.getByRole('button', { name: 'Somewhere else' });
    elsewhere.focus();

    // The close happens in a native `focusout` listener, so React flushes it outside the click's
    // act() scope — wait for the state, then assert that focus was NOT dragged back.
    await waitFor(() => {
      expect(trigger).toHaveAttribute('aria-expanded', 'false');
    });
    expect(elsewhere).toHaveFocus();
  });

  it('given an open panel, when the links are counted, then all 3 L1 and all 10 leaves are there', async () => {
    const user = userEvent.setup();
    render(<NavPanel />);

    await user.click(screen.getByRole('button', { name: /shop/i }));

    const hrefs = screen
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'))
      .filter((href): href is string => href !== null);

    const leafHrefs = hrefs.filter((href) => href.split('/').length === 4);
    expect(new Set(leafHrefs).size).toBe(10);

    for (const l1 of CATEGORY_TREE) {
      expect(hrefs).toContain(`/shop/${l1.slug}`);
    }
  });

  it('given the panel, when the DOM is searched, then no reserved or retired slug appears', async () => {
    const user = userEvent.setup();
    const { container } = render(<NavPanel />);

    await user.click(screen.getByRole('button', { name: /shop/i }));

    // OQ-10's four plus the retired canon-§4.1 lines (AMENDMENT-02 §2/§4).
    const reserved = [
      'jewellery',
      'stationery',
      'apparel',
      'kits-and-patterns',
      'wool-crafts',
      'crochet',
      'toys',
      'home-decor',
      '/shop/paintings',
    ];
    for (const slug of reserved) {
      expect(container.innerHTML).not.toContain(slug);
    }
  });
});
