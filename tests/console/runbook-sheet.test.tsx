import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RunbookEntry } from '@repo/core/runbook';

/**
 * Phase 34e §6 — the Help sheet, rendered (the jsdom half of AC-1/AC-2 and AC-7). `Help` opens the
 * Runbook AT THE ENTRY for the current route (ADM-020); `/` opens `today`, `/orders` opens a
 * different, correct entry; `?help={id}` deep-links; the open sheet has zero critical/serious axe
 * violations. Focus-trap, `inert` background and Esc-closes are the browser's job, proven in the
 * e2e/axe specs — jsdom does not implement the top layer.
 */

let currentPath = '/';
vi.mock('next/navigation', () => ({ usePathname: () => currentPath }));

const { RunbookSheet } = await import('../../apps/console/src/ui/runbook/runbook-sheet');

const ENTRIES: readonly RunbookEntry[] = [
  {
    id: 'today',
    title: 'What Today is telling me',
    routes: ['/'],
    covers: [],
    blocks: [{ kind: 'paragraph', text: 'Today gathers everything waiting on you.' }],
  },
  {
    id: 'ship-an-order',
    title: 'Packing and shipping an order',
    routes: ['/orders', '/orders/*'],
    covers: [],
    blocks: [
      { kind: 'paragraph', text: 'When an Order is paid, it is ready to leave the studio.' },
      { kind: 'list', items: ['Pack the Piece with care.', 'Mark it shipped and add tracking.'] },
    ],
  },
  {
    id: 'who-to-call',
    title: 'Who to call when something is really wrong',
    routes: ['*'],
    covers: [],
    blocks: [{ kind: 'paragraph', text: 'First, breathe. Nothing you built is lost.' }],
  },
];

afterEach(() => {
  cleanup();
  currentPath = '/';
  window.history.replaceState({}, '', '/');
});

async function blockingViolations(): Promise<string[]> {
  const results = await axe.run(document.body, { resultTypes: ['violations'] });
  return results.violations
    .filter((v) => v.impact === 'critical' || v.impact === 'serious')
    .map((v) => v.id);
}

describe('RunbookSheet: given a route, when Help is tapped, then the right entry opens (ADM-020)', () => {
  it('shows a focusable, labelled `Help` button that starts collapsed', () => {
    render(<RunbookSheet entries={ENTRIES} />);
    const help = screen.getByRole('button', { name: 'Help' });
    expect(help.getAttribute('aria-haspopup')).toBe('dialog');
    expect(help.getAttribute('aria-expanded')).toBe('false');
  });

  it('opens `today` on `/`', () => {
    currentPath = '/';
    render(<RunbookSheet entries={ENTRIES} />);
    fireEvent.click(screen.getByRole('button', { name: 'Help' }));
    // getByRole throws if the heading is absent, so a return value proves the sheet opened at it.
    expect(screen.getByRole('heading', { name: 'What Today is telling me' })).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Help' }).getAttribute('aria-expanded')).toBe('true');
  });

  it('opens a DIFFERENT, correct entry on `/orders` (AC-1)', () => {
    currentPath = '/orders';
    render(<RunbookSheet entries={ENTRIES} />);
    fireEvent.click(screen.getByRole('button', { name: 'Help' }));
    expect(screen.getByRole('heading', { name: 'Packing and shipping an order' })).not.toBeNull();
    expect(screen.queryByRole('heading', { name: 'What Today is telling me' })).toBeNull();
    // The body's list items render as plain elements — no markdown parser in the client.
    expect(screen.getByText('Pack the Piece with care.')).not.toBeNull();
  });

  it('deep-links straight to an entry via `?help={id}` (AC-1)', () => {
    window.history.replaceState({}, '', '/?help=who-to-call');
    render(<RunbookSheet entries={ENTRIES} />);
    expect(
      screen.getByRole('heading', { name: 'Who to call when something is really wrong' }),
    ).not.toBeNull();
  });

  it('the URL carries `?help={id}` after opening, so the sheet is shareable', () => {
    currentPath = '/';
    render(<RunbookSheet entries={ENTRIES} />);
    fireEvent.click(screen.getByRole('button', { name: 'Help' }));
    expect(new URL(window.location.href).searchParams.get('help')).toBe('today');
  });

  it('the open sheet has zero critical or serious axe violations (AC-7)', async () => {
    currentPath = '/orders';
    render(<RunbookSheet entries={ENTRIES} />);
    fireEvent.click(screen.getByRole('button', { name: 'Help' }));
    expect(await blockingViolations()).toStrictEqual([]);
  });
});
