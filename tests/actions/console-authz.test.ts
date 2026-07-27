import { describe, expect, it } from 'vitest';

import type { AdminFactors, AdminRole } from '@repo/core/authz';

import { newId } from '@repo/core';

import { undoAction } from '../../apps/console/src/actions/audit';
import {
  resolveConsoleAccess,
  type ConsoleAccess,
  type ConsoleAccessDeps,
} from '../../apps/console/src/server/console-access';
import { resolveDashboardBadges } from '../../apps/console/src/server/console-dashboard';
import type { DashboardSnapshot } from '@repo/db/repositories/console-dashboard';

/**
 * The ROUTE-LEVEL half of AC-6 (phase 34a §6), with the client stubbed HOSTILE.
 *
 * `resolveConsoleAccess` is the `(console)` gate. It is driven here with injected loaders — a
 * loader that throws, a session with no passkey factor, a missing principal — so the default-deny
 * property is proven WITHOUT a database (SM-03, SEC-226, SEC-236). Two properties matter:
 *
 *   1. **No session → `not-found`, never a `/signin` redirect** (SEC-236: no oracle for "the
 *      Console is here"). Every unauthenticated variant collapses to the SAME verdict, so nothing
 *      leaks WHICH internal check refused.
 *   2. **Signed in without the capability → `forbidden`** (the `/403` view). A Google-only session
 *      derives `VISITOR` and is refused, even though the row is valid.
 *
 * 34b and 34c extend this file (the dashboard loader and `audit.undo` halves); it is left
 * importable and self-contained.
 */

const TOKEN = 'a-token';

/** A live, fully-authenticated owner: session resolves, setup complete, both factors, role OWNER. */
const OWNER_FACTORS: AdminFactors = { google: true, passkey: true, stepUpAt: {} };
/** Google done, passkey NOT — the state `deriveMode` maps to `VISITOR` (D5). */
const GOOGLE_ONLY_FACTORS: AdminFactors = { google: true, passkey: false, stepUpAt: {} };

/** A baseline "everything is fine" dependency set; each test overrides exactly what it exercises. */
function deps(overrides: Partial<ConsoleAccessDeps> = {}): ConsoleAccessDeps {
  return {
    resolveSession: () => Promise.resolve({ sessionId: 'sess-1', adminUserId: 'admin-1' }),
    landingFor: () => Promise.resolve('/'),
    loadFactors: () => Promise.resolve(OWNER_FACTORS),
    loadRole: () => Promise.resolve<AdminRole>('OWNER'),
    loadDisplayName: () => Promise.resolve('Aarti'),
    ...overrides,
  };
}

function kindOf(access: ConsoleAccess): ConsoleAccess['kind'] {
  return access.kind;
}

describe('the (console) gate — no valid session is the opaque not-found (SEC-236)', () => {
  it('given no token and no session, then it is not-found — never a /signin redirect', async () => {
    const access = await resolveConsoleAccess(undefined, deps({ resolveSession: () => Promise.resolve(null) }));
    expect(access).toStrictEqual({ kind: 'not-found' });
  });

  it('given the session loader THROWS (a DB that cannot answer), then it fails closed to not-found', async () => {
    const access = await resolveConsoleAccess(
      TOKEN,
      deps({ resolveSession: () => Promise.reject(new Error('db down')) }),
    );
    expect(access).toStrictEqual({ kind: 'not-found' });
  });

  it('given no active principal behind the id (landing null), then it is not-found', async () => {
    const access = await resolveConsoleAccess(TOKEN, deps({ landingFor: () => Promise.resolve(null) }));
    expect(access).toStrictEqual({ kind: 'not-found' });
  });

  it('given the role cannot be read (no principal), then it is not-found', async () => {
    const access = await resolveConsoleAccess(TOKEN, deps({ loadRole: () => Promise.resolve(null) }));
    expect(access).toStrictEqual({ kind: 'not-found' });
  });

  it('does not leak which check failed — every unauthenticated variant is the SAME verdict', async () => {
    const variants = [
      deps({ resolveSession: () => Promise.resolve(null) }),
      deps({ resolveSession: () => Promise.reject(new Error('boom')) }),
      deps({ landingFor: () => Promise.resolve(null) }),
      deps({ landingFor: () => Promise.reject(new Error('boom')) }),
      deps({ loadRole: () => Promise.resolve(null) }),
    ];
    const verdicts = await Promise.all(variants.map((d) => resolveConsoleAccess(TOKEN, d)));
    for (const verdict of verdicts) {
      expect(verdict).toStrictEqual({ kind: 'not-found' });
    }
  });
});

describe('the (console) gate — the setup wall and the capability check', () => {
  it('given setup is unfinished, then it redirects to /setup', async () => {
    const access = await resolveConsoleAccess(TOKEN, deps({ landingFor: () => Promise.resolve('/setup') }));
    expect(access).toStrictEqual({ kind: 'setup', path: '/setup' });
  });

  it('given a valid session with NO passkey factor, then it is forbidden (/403), not admitted', async () => {
    // deriveMode maps a Google-only admin session to VISITOR, which cannot read the Console.
    const access = await resolveConsoleAccess(TOKEN, deps({ loadFactors: () => Promise.resolve(GOOGLE_ONLY_FACTORS) }));
    expect(kindOf(access)).toBe('forbidden');
  });

  it('given the factors cannot be read, then it fails closed to forbidden', async () => {
    const access = await resolveConsoleAccess(TOKEN, deps({ loadFactors: () => Promise.reject(new Error('boom')) }));
    expect(kindOf(access)).toBe('forbidden');
  });

  it('given a fully-authenticated owner, then it is ok and carries the display name', async () => {
    const access = await resolveConsoleAccess(TOKEN, deps());
    expect(access.kind).toBe('ok');
    if (access.kind === 'ok') {
      expect(access.principal.mode).toBe('OWNER_CONSOLE');
      expect(access.principal.displayName).toBe('Aarti');
      expect(access.principal.factors.passkey).toBe(true);
    }
  });

  it('admits an owner even when the display name is unreadable (it is display-only)', async () => {
    const access = await resolveConsoleAccess(TOKEN, deps({ loadDisplayName: () => Promise.resolve(null) }));
    expect(access.kind).toBe('ok');
    if (access.kind === 'ok') expect(access.principal.displayName).toBeNull();
  });
});

/**
 * The DASHBOARD-LOADER half of AC-6 / §5 AC-12 (phase 34b §6), client stubbed HOSTILE.
 *
 * `resolveDashboardBadges` is the badge read. A forged payload, a session with no capability, or
 * no session at all must be refused server-side — returning EMPTY badge values (every badge renders
 * `—`, ADM-124) and NOTHING about which gate failed, WITHOUT the snapshot loader ever being called.
 * The badge is display only; the routes are still denied by the same gate on every request (SM-03).
 */
const SNAPSHOT: DashboardSnapshot = {
  lastUpdatedAt: '2026-07-25T10:00:00.000Z',
  needsYouNow: 7,
  paymentsFailed: 1,
  toPack: 2,
  late: 1,
  commissions: 1,
  messagesUnanswered: 3,
  reviewsPending: 1,
  onHold: 1,
  returns: 1,
  lowStock: 4,
  hasChargeback: true,
};

describe('the dashboard badge loader — default deny, snapshot never read on refusal (AC-12, SM-03)', () => {
  it('given no session, then badges are empty and the snapshot loader is NEVER called', async () => {
    let called = false;
    const result = await resolveDashboardBadges(TOKEN, {
      access: deps({ resolveSession: () => Promise.resolve(null) }),
      loadSnapshot: () => {
        called = true;
        return Promise.resolve(SNAPSHOT);
      },
    });
    expect(result).toStrictEqual({ badgeValues: {}, lastUpdatedAt: null });
    expect(called).toBe(false);
  });

  it('given a forged/thrown session read, then it fails closed to empty badges (no leak)', async () => {
    const result = await resolveDashboardBadges(TOKEN, {
      access: deps({ resolveSession: () => Promise.reject(new Error('forged')) }),
      loadSnapshot: () => Promise.reject(new Error('should not be reached')),
    });
    expect(result).toStrictEqual({ badgeValues: {}, lastUpdatedAt: null });
  });

  it('given a signed-in session WITHOUT the passkey capability, then empty badges (forbidden, not admitted)', async () => {
    const result = await resolveDashboardBadges(TOKEN, {
      access: deps({ loadFactors: () => Promise.resolve(GOOGLE_ONLY_FACTORS) }),
      loadSnapshot: () => Promise.reject(new Error('should not be reached')),
    });
    expect(result.badgeValues).toStrictEqual({});
    expect(result.lastUpdatedAt).toBeNull();
  });

  it('given an admitted owner, then the DASH-nn badges are mapped and unsourced keys are omitted (render —)', async () => {
    const result = await resolveDashboardBadges(TOKEN, {
      access: deps(),
      loadSnapshot: () => Promise.resolve(SNAPSHOT),
    });
    expect(result.badgeValues).toStrictEqual({
      needsYouNow: '7',
      unanswered: '3', // DASH-07 — the Enquiries badge (AC-1)
      pending: '1', // DASH-08
      lowStock: '4', // DASH-10
      pastSla: '1', // §5.2.3 row 4 — commissions waiting
    });
    // No DASH-nn source in 34b for these three ⇒ omitted ⇒ nav renders `—` (ADM-124).
    expect(result.badgeValues.ordersNeedingAction).toBeUndefined();
    expect(result.badgeValues.needsWork).toBeUndefined();
    expect(result.badgeValues.missingAlt).toBeUndefined();
    expect(result.lastUpdatedAt).toBe('2026-07-25T10:00:00.000Z');
  });

  it('omits a metric that is null so its badge renders — (ADM-124), never 0', async () => {
    const result = await resolveDashboardBadges(TOKEN, {
      access: deps(),
      loadSnapshot: () => Promise.resolve({ ...SNAPSHOT, messagesUnanswered: null }),
    });
    expect(result.badgeValues.unanswered).toBeUndefined();
  });
});

/**
 * The `audit.undo` half of AC-12 (phase 34c §2.8), the ONE thing Today may write, client stubbed
 * HOSTILE. A payload with no session (an unauthenticated forgery) is refused server-side BEFORE any
 * database read — the gate short-circuits at step 1 — and returns the opaque `NOT_PERMITTED`,
 * leaking nothing about which check refused (SEC-228, SEC-236). The write-and-refusal paths WITH a
 * real session are proven against Postgres in `tests/actions/undo.test.ts` (phase 32e).
 */
describe('audit.undo — default deny, no session, no oracle (AC-12, SM-03)', () => {
  const forged = { origin: null, cookieHeader: null, ip: null, userAgent: null };

  it('a payload with no session is refused NOT_PERMITTED and writes nothing', async () => {
    const result = await undoAction({ auditId: newId(), idempotencyKey: `k-${newId()}` }, forged);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('NOT_PERMITTED');
  });

  it('a forged extra field does not change the verdict — still the opaque NOT_PERMITTED', async () => {
    const result = await undoAction(
      { auditId: newId(), idempotencyKey: `k-${newId()}`, isAdmin: true },
      forged,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('NOT_PERMITTED');
  });
});
