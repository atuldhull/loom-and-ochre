import { describe, expect, it } from 'vitest';

import { newId } from '@repo/core';

import { updateProduct } from '../../apps/console/src/actions/product';

/**
 * AC-8 (phase 34d §6) — the harness's action, client stubbed HOSTILE (SM-03).
 *
 * The `_dev/console-form` harness drives the EXISTING `product.update` action, so the property that
 * matters is the action's own default-deny gate: a forged payload, a session without the capability,
 * or a forged `expectedVersion`/id is refused SERVER-SIDE, writes nothing, and leaks nothing about
 * which gate failed (SEC-226, SEC-228, SEC-236). The action's first line is `assertAdminAction`; a
 * request with no session short-circuits at step 1, before any database read, so nothing is written
 * — and the caller sees only the opaque `NOT_PERMITTED`, never which check refused.
 *
 * The WITH-a-real-session write and refusal paths (a genuine save, a stale version) are proven
 * against Postgres in `tests/actions/*` (phase 32c) and end-to-end in
 * `apps/console/e2e/console-*.spec.ts` (phase 34d). This file is the no-session, no-oracle half.
 */

const forged = { origin: null, cookieHeader: null, ip: null, userAgent: null };

describe('product.update (the harness action) — default deny, no session, no oracle', () => {
  it('a well-formed payload with NO session is refused NOT_PERMITTED and writes nothing', async () => {
    const result = await updateProduct(
      {
        productId: newId(),
        expectedVersion: 3,
        idempotencyKey: `k-${newId()}`,
        title: 'A hostile edit',
      },
      forged,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('NOT_PERMITTED');
  });

  it('a forged privilege field does not change the verdict — still the opaque NOT_PERMITTED', async () => {
    const result = await updateProduct(
      {
        productId: newId(),
        expectedVersion: 3,
        idempotencyKey: `k-${newId()}`,
        title: 'A hostile edit',
        // The classic forgeries. Authorisation precedes validation, so these never even reach the
        // strict schema — and they could not smuggle a privilege in if they did (AC-S5).
        isAdmin: true,
        mode: 'OWNER_CONSOLE',
        confirmed: true,
      },
      forged,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('NOT_PERMITTED');
  });

  it('a forged id/expectedVersion with no session is STILL refused before any read (no IDOR oracle)', async () => {
    const result = await updateProduct(
      { productId: newId(), expectedVersion: 999_999, idempotencyKey: `k-${newId()}`, title: 'x' },
      forged,
    );
    expect(result.ok).toBe(false);
    // Not STALE_VERSION, not INVALID_INPUT — the gate refuses first, so nothing confirms the row.
    if (!result.ok) expect(result.code).toBe('NOT_PERMITTED');
  });
});
