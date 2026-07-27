import { render } from '@testing-library/react';
import axe from 'axe-core';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { labelFor, orderNeedsYouNow, TODAY_VIEW_HREF, type TodayRow } from '@repo/core/console';

import type { TodayView as TodayViewData } from '../../apps/console/src/server/console-dashboard';
import { TodayView } from '../../apps/console/src/ui/today/today-view';

/**
 * Today (`PAGE-ADM-03`) — the SCREEN half of phase 34c (§2.1–§2.7). `TodayView` is a pure,
 * server-rendered component: it takes the payload `resolveTodayView` computes and turns it into
 * markup, so the row order, the exact labels, the `?view=` links, the empty/brand-new/failure
 * states, the `fxRate` footnote, the sparkline's `<table>` and the ADM-003 undo boundary are all
 * provable here, with no DOM engine and no database.
 */

function needsRow(key: TodayRow['key'], count: number, hasChargeback = false): TodayRow {
  return { key, count, label: labelFor(key, count), href: TODAY_VIEW_HREF[key], hasChargeback };
}

const OK_BASE: Extract<TodayViewData, { kind: 'ok' }> = {
  kind: 'ok',
  lastUpdatedAt: '2026-07-25T08:14:00.000Z',
  needsYouNow: [needsRow('TO_PACK', 2), needsRow('COMMISSIONS', 1)],
  cards: {
    ordersToday: { ok: true, value: { count: 3, cancelledCount: 0 } },
    capturedToday: { ok: true, value: { capturedMinor: 840000n, currency: 'INR', notConvertedCount: 0 } },
    sparkline: {
      ok: true,
      value: Array.from({ length: 14 }, (_v, index) => ({
        date: `2026-07-${String(12 + index).padStart(2, '0')}`,
        capturedMinor: BigInt(index * 10000),
      })),
    },
  },
  studio: { ok: true, value: [] },
  lowStock: 7,
  recentActivity: { ok: true, value: [] },
  hasAnyProduct: true,
  allFailed: false,
};

function markup(view: TodayViewData): string {
  return renderToStaticMarkup(<TodayView view={view} />);
}

describe('Needs you now — exact labels, order, ≥1 tap target per row to its ?view= (AC-1/3)', () => {
  it('renders the exact seeded strings and their pre-filtered links', () => {
    const html = markup(OK_BASE);
    expect(html).toContain('2 orders to pack');
    expect(html).toContain('1 commission waiting on you');
    expect(html).toContain('href="/orders?view=to-pack"');
    expect(html).toContain('href="/commissions?view=waiting"');
  });

  it('an unresolved chargeback sorts the payments row FIRST, whatever the other counts (AC-5)', () => {
    const rows = orderNeedsYouNow([
      needsRow('TO_PACK', 9),
      needsRow('LATE', 9),
      needsRow('PAYMENTS_FAILED', 1, true),
    ]);
    const html = markup({ ...OK_BASE, needsYouNow: rows });
    const firstLabel = html.indexOf('1 payment failed or disputed');
    const toPack = html.indexOf('9 orders to pack');
    expect(firstLabel).toBeGreaterThanOrEqual(0);
    expect(firstLabel).toBeLessThan(toPack);
  });

  it('all queues empty ⇒ the single reassurance line, and no zero rows drawn (AC-6)', () => {
    const html = markup({ ...OK_BASE, needsYouNow: [], studio: { ok: true, value: [] } });
    expect(html).toContain('Nothing needs you. The studio is clear.');
    expect(html).not.toContain('0 orders to pack');
  });
});

describe('Today cards — money rendered once, never a float; the fxRate footnote (AC-9)', () => {
  it('captured today renders ₹ and the null-fxRate footnote', () => {
    const html = markup({
      ...OK_BASE,
      cards: {
        ...OK_BASE.cards,
        capturedToday: { ok: true, value: { capturedMinor: 840000n, currency: 'INR', notConvertedCount: 1 } },
      },
    });
    expect(html).toContain('₹8,400');
    expect(html).toContain('1 payment is not converted yet.');
  });

  it('two unconverted payments read in the plural', () => {
    const html = markup({
      ...OK_BASE,
      cards: {
        ...OK_BASE.cards,
        capturedToday: { ok: true, value: { capturedMinor: 0n, currency: 'INR', notConvertedCount: 2 } },
      },
    });
    expect(html).toContain('₹0'); // zero is ₹0, never — (ADM-124)
    expect(html).toContain('2 payments are not converted yet.');
  });

  it('the sparkline has a <table> equivalent with all fourteen days (A11Y, AC-13)', () => {
    const html = markup(OK_BASE);
    expect(html).toContain('<table');
    expect(html).toContain('Money captured each day for the last fourteen days');
    expect((html.match(/<th scope="row">/g) ?? []).length).toBe(14);
    expect(html).not.toContain('canvas'); // no chart library
  });
});

describe('per-card failure vs whole-page failure (AC-7)', () => {
  it('one card fails ⇒ ONLY that card says "This didn\'t load"; the rest still renders', () => {
    const html = markup({
      ...OK_BASE,
      cards: { ...OK_BASE.cards, capturedToday: { ok: false } },
    });
    expect(html).toMatch(/This didn(&#x27;|')t load\./);
    expect(html).toContain('2 orders to pack'); // the triage queue is untouched
    expect(html).toContain('href="/orders?view=to-pack"');
  });

  it('every loader down ⇒ the whole-page copy with links to /orders and /products', () => {
    const html = markup({
      kind: 'ok',
      lastUpdatedAt: OK_BASE.lastUpdatedAt,
      needsYouNow: [],
      cards: { ordersToday: { ok: false }, capturedToday: { ok: false }, sparkline: { ok: false } },
      studio: { ok: false },
      lowStock: null,
      recentActivity: { ok: false },
      hasAnyProduct: true,
      allFailed: true,
    });
    expect(html).toContain('Today could not load. Your orders and products are safe.');
    expect(html).toContain('href="/orders"');
    expect(html).toContain('href="/products"');
  });

  it('a denied read renders the same whole-page copy (SM-03)', () => {
    const html = markup({ kind: 'denied' });
    expect(html).toContain('Today could not load. Your orders and products are safe.');
  });
});

describe('the brand-new shop shell (§2.7)', () => {
  it('no products ⇒ "You have not listed anything yet." + one button, and no other section', () => {
    const html = markup({ ...OK_BASE, hasAnyProduct: false });
    expect(html).toContain('You have not listed anything yet.');
    expect(html).toContain('Add your first piece');
    expect(html).toContain('href="/products/new"');
    expect(html).not.toContain('Needs you now');
  });
});

describe('the studio — queuePosition DOM order, overdue as text (AC-1)', () => {
  it('renders entries in the given order with the overdue one saying "overdue" in words', () => {
    const html = markup({
      ...OK_BASE,
      studio: {
        ok: true,
        value: [
          { kind: 'ORDER', title: 'Indigo shawl', customerFirstName: 'Meera', promisedShipDate: '2026-07-20', daysRemaining: -5, orderNumber: 'AAA-0001' },
          { kind: 'ORDER', title: 'Wool runner', customerFirstName: 'Kavya', promisedShipDate: '2026-07-30', daysRemaining: 5, orderNumber: 'AAA-0002' },
        ],
      },
    });
    const first = html.indexOf('AAA-0001');
    const second = html.indexOf('AAA-0002');
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThan(second);
    expect(html).toContain('overdue by 5 days');
    expect(html).toContain('href="/orders/AAA-0001"');
  });
});

describe('the undo boundary — ADM-003 (AC-11)', () => {
  const activity = (undo: 'undo' | 'audit-link' | 'none') => ({
    ...OK_BASE,
    recentActivity: {
      ok: true as const,
      value: [
        {
          id: '0198d2f0-0000-7000-8000-00000000abcd',
          at: '2026-07-25T07:00:00.000Z',
          action: 'product.update',
          entityType: 'Product',
          entityId: 'p1',
          reason: null,
          undo,
        },
      ],
    },
  });

  it('an unguarded row renders an inline Undo button', () => {
    const html = markup(activity('undo'));
    expect(html).toContain('>Undo<');
    expect(html).not.toContain('Undo in the audit log');
  });

  it('a guarded row renders ONLY the link to /audit — no inline Undo button anywhere', () => {
    const html = markup(activity('audit-link'));
    expect(html).toContain('Undo in the audit log');
    expect(html).toContain('href="/audit"');
    expect(html).not.toContain('<button');
  });

  it('an unregistered action renders NO undo affordance', () => {
    const html = markup(activity('none'));
    expect(html).not.toContain('>Undo<');
    expect(html).not.toContain('Undo in the audit log');
  });
});

describe('Nearly gone — DASH-10 (§2.5)', () => {
  it('a count links to the low-stock inventory view', () => {
    const html = markup(OK_BASE);
    expect(html).toContain('7 pieces are nearly gone');
    expect(html).toContain('href="/inventory?view=low-stock"');
  });

  it('zero reads "Nothing is running low."; a failed read says so', () => {
    expect(markup({ ...OK_BASE, lowStock: 0 })).toContain('Nothing is running low.');
    expect(markup({ ...OK_BASE, lowStock: null })).toMatch(/This didn(&#x27;|')t load\./);
  });
});

describe('accessibility — zero critical/serious structural axe violations (AC-13)', () => {
  it('the fully-populated Today has one h1-free heading tree and labelled sections', async () => {
    const view: TodayViewData = {
      ...OK_BASE,
      studio: {
        ok: true,
        value: [
          { kind: 'ORDER', title: 'Indigo shawl', customerFirstName: 'Meera', promisedShipDate: '2026-07-20', daysRemaining: -5, orderNumber: 'AAA-0001' },
        ],
      },
      recentActivity: {
        ok: true,
        value: [
          { id: 'r1', at: '2026-07-25T07:00:00.000Z', action: 'product.update', entityType: 'Product', entityId: 'p1', reason: null, undo: 'undo' },
        ],
      },
    };
    const { container } = render(<TodayView view={view} />);
    // jsdom has no layout engine, so colour-contrast/target-size come back "incomplete" — checked
    // by hand + in the browser axe spec. Everything structural is checked here.
    const results = await axe.run(container, { resultTypes: ['violations'] });
    const blocking = results.violations.filter(
      (violation) => violation.impact === 'critical' || violation.impact === 'serious',
    );
    expect(blocking.map((violation) => violation.id)).toStrictEqual([]);
  });
});
