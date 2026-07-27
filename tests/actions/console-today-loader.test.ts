import { describe, expect, it } from 'vitest';

import type { AdminFactors, AdminRole } from '@repo/core/authz';

import type { ConsoleAccessDeps } from '../../apps/console/src/server/console-access';
import {
  resolveTodayView,
  type TodayLoaderDeps,
} from '../../apps/console/src/server/console-dashboard';
import type { DashboardSnapshot } from '@repo/db/repositories/console-dashboard';

/**
 * `resolveTodayView` — the Today loader's ORCHESTRATION (phase 34c §2.1, AC-7, ADM-120, SM-03),
 * driven with the client stubbed. Pure over injected deps, so no database is needed: the
 * separately-throwable seam (one loader down ⇒ that card only), the whole-page collapse (every
 * loader down), the default-deny gate, and the "Needs you now" counts coming from the ONE snapshot
 * are all provable here.
 */

const OWNER_FACTORS: AdminFactors = { google: true, passkey: true, stepUpAt: {} };

function accessDeps(overrides: Partial<ConsoleAccessDeps> = {}): ConsoleAccessDeps {
  return {
    resolveSession: () => Promise.resolve({ sessionId: 'sess-1', adminUserId: 'admin-1' }),
    landingFor: () => Promise.resolve('/'),
    loadFactors: () => Promise.resolve(OWNER_FACTORS),
    loadRole: () => Promise.resolve<AdminRole>('OWNER'),
    loadDisplayName: () => Promise.resolve('Aarti'),
    ...overrides,
  };
}

const SNAPSHOT: DashboardSnapshot = {
  lastUpdatedAt: '2026-07-25T08:14:00.000Z',
  needsYouNow: 3,
  paymentsFailed: 1,
  toPack: 2,
  late: null,
  commissions: 1,
  messagesUnanswered: 3,
  reviewsPending: null,
  onHold: null,
  returns: null,
  lowStock: 7,
  hasChargeback: true,
};

function deps(overrides: Partial<TodayLoaderDeps> = {}): TodayLoaderDeps {
  return {
    access: accessDeps(),
    loadSnapshot: () => Promise.resolve(SNAPSHOT),
    loadOrdersToday: () => Promise.resolve({ count: 3, cancelledCount: 0 }),
    loadCapturedToday: () => Promise.resolve({ capturedMinor: 840000n, currency: 'INR', notConvertedCount: 0 }),
    loadSparkline: () => Promise.resolve([{ date: '2026-07-25', capturedMinor: 840000n }]),
    loadStudio: () => Promise.resolve([]),
    loadLowStock: () => Promise.resolve(7),
    loadRecentActivity: () =>
      Promise.resolve([
        { id: 'r1', at: new Date('2026-07-25T07:00:00.000Z'), action: 'product.update', entityType: 'Product', entityId: 'p1', reason: null, undoesAuditId: null },
      ]),
    hasAnyProduct: () => Promise.resolve(true),
    resolveUndo: () => 'undo',
    ...overrides,
  };
}

describe('default deny — a read is not exempt (SM-03)', () => {
  it('no session ⇒ denied, and no loader is consulted', async () => {
    let touched = false;
    const view = await resolveTodayView(undefined, {
      ...deps({
        access: accessDeps({ resolveSession: () => Promise.resolve(null) }),
        loadSnapshot: () => {
          touched = true;
          return Promise.resolve(SNAPSHOT);
        },
      }),
    });
    expect(view.kind).toBe('denied');
    expect(touched).toBe(false);
  });
});

describe('the "Needs you now" counts come from the ONE snapshot (ADM-120)', () => {
  it('maps the snapshot to ordered rows, hides null metrics, and puts the chargeback row first', async () => {
    const view = await resolveTodayView('tok', deps());
    expect(view.kind).toBe('ok');
    if (view.kind !== 'ok') return;
    // paymentsFailed carries the chargeback ⇒ first; null metrics (late/reviews/onHold/returns) omitted.
    expect(view.needsYouNow.map((row) => row.key)).toStrictEqual([
      'PAYMENTS_FAILED',
      'TO_PACK',
      'COMMISSIONS',
      'MESSAGES',
    ]);
    expect(view.needsYouNow[0]?.label).toBe('1 payment failed or disputed');
    expect(view.lastUpdatedAt).toBe('2026-07-25T08:14:00.000Z');
  });
});

describe('the separately-throwable card seam (AC-7)', () => {
  it('one loader down ⇒ that card is not-ok, the rest resolve, and the page is not whole-failed', async () => {
    const view = await resolveTodayView('tok', deps({
      loadCapturedToday: () => Promise.reject(new Error('revenue query down')),
    }));
    expect(view.kind).toBe('ok');
    if (view.kind !== 'ok') return;
    expect(view.cards.capturedToday.ok).toBe(false);
    expect(view.cards.ordersToday.ok).toBe(true);
    expect(view.allFailed).toBe(false);
    expect(view.needsYouNow.length).toBeGreaterThan(0); // triage untouched
  });

  it('every loader down ⇒ allFailed, so the whole-page copy shows', async () => {
    const boom = () => Promise.reject(new Error('down'));
    const view = await resolveTodayView('tok', deps({
      loadSnapshot: boom,
      loadOrdersToday: boom,
      loadCapturedToday: boom,
      loadSparkline: boom,
      loadStudio: boom,
      loadLowStock: boom,
      loadRecentActivity: boom,
    }));
    expect(view.kind).toBe('ok');
    if (view.kind !== 'ok') return;
    expect(view.allFailed).toBe(true);
  });
});

describe('the undo affordance is decided per row (ADM-003)', () => {
  it('maps resolveUndo onto each recent-activity row', async () => {
    const view = await resolveTodayView('tok', deps({ resolveUndo: () => 'audit-link' }));
    if (view.kind !== 'ok' || !view.recentActivity.ok) throw new Error('expected ok');
    expect(view.recentActivity.value[0]?.undo).toBe('audit-link');
  });
});
