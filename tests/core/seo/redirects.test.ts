import { isSafeRedirectPath, MAX_REDIRECT_HOPS, planRedirect, type RedirectRow } from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 15d §6 — `planRedirect`, the pure half of the write path (PRD §17.7 RD-2/RD-3).
 *
 * Everything here is framework-free: no database, no clock, no ORM type. The transactional half
 * (the audit row, the rollback, the sold-Piece refusal) is `tests/db/redirects.test.ts`, against
 * a real Postgres.
 */

const rows = (...pairs: readonly (readonly [string, string])[]): readonly RedirectRow[] =>
  pairs.map(([fromPath, toPath]) => ({ fromPath, toPath }));

describe('RD-2 — chain collapse: the table never contains a chain', () => {
  it('given an existing a->b, when b->c is written, then a is rewritten to c', () => {
    const plan = planRedirect(rows(['/a', '/b']), { fromPath: '/b', toPath: '/c' });

    expect(plan).toStrictEqual({
      kind: 'OK',
      insert: { fromPath: '/b', toPath: '/c' },
      rewrite: [{ fromPath: '/a', toPath: '/c' }],
    });
  });

  it('given TWO branches a->b and x->b, when b->c is written, then BOTH collapse to c', () => {
    const plan = planRedirect(rows(['/a', '/b'], ['/x', '/b']), { fromPath: '/b', toPath: '/c' });

    expect(plan.kind).toBe('OK');
    if (plan.kind !== 'OK') return;
    // SEO-18: a chain is a build failure, so a HALF-collapsed table is the defect this asserts
    // against — the branch nobody remembered is the one that goes on serving two hops.
    expect([...plan.rewrite]).toStrictEqual([
      { fromPath: '/a', toPath: '/c' },
      { fromPath: '/x', toPath: '/c' },
    ]);
  });

  it('given rows that point elsewhere, when a new one is written, then nothing is rewritten', () => {
    const plan = planRedirect(rows(['/a', '/b'], ['/p', '/q']), { fromPath: '/m', toPath: '/n' });

    expect(plan.kind).toBe('OK');
    if (plan.kind !== 'OK') return;
    expect(plan.rewrite).toStrictEqual([]);
  });

  it('given no existing rows at all, when the first is written, then it is a bare insert', () => {
    const plan = planRedirect([], { fromPath: '/a', toPath: '/b' });

    expect(plan).toStrictEqual({
      kind: 'OK',
      insert: { fromPath: '/a', toPath: '/b' },
      rewrite: [],
    });
  });
});

describe('RD-3 — a loop and a self-reference are refused BEFORE the write', () => {
  it('given a path pointing at itself, then REDIRECT_SELF', () => {
    expect(planRedirect([], { fromPath: '/a', toPath: '/a' })).toStrictEqual({
      kind: 'REFUSED',
      code: 'REDIRECT_SELF',
    });
  });

  it('given an existing b->a, when a->b is written, then REDIRECT_LOOP', () => {
    expect(planRedirect(rows(['/b', '/a']), { fromPath: '/a', toPath: '/b' })).toStrictEqual({
      kind: 'REFUSED',
      code: 'REDIRECT_LOOP',
    });
  });

  it('given a LONGER existing chain b->c->a, when a->b is written, then REDIRECT_LOOP', () => {
    expect(
      planRedirect(rows(['/b', '/c'], ['/c', '/a']), { fromPath: '/a', toPath: '/b' }),
    ).toStrictEqual({ kind: 'REFUSED', code: 'REDIRECT_LOOP' });
  });

  it('given a cycle ALREADY forced into the table, when an unrelated row is written, then the walk terminates', () => {
    // A cycle can only reach the table through raw SQL, and the walk must not spin on one — a
    // hung write path is a worse outcome than the bad row it tripped over.
    const forced = rows(['/x', '/y'], ['/y', '/x']);

    expect(planRedirect(forced, { fromPath: '/a', toPath: '/x' })).toStrictEqual({
      kind: 'OK',
      insert: { fromPath: '/a', toPath: '/x' },
      rewrite: [],
    });
  });
});

describe('the open-redirect guard — `isSafeRedirectPath`', () => {
  it('given a site-relative path, then it is accepted', () => {
    expect(isSafeRedirectPath('/products/indigo-fields-no-7')).toBe(true);
    expect(isSafeRedirectPath('/')).toBe(true);
  });

  it('given a protocol-relative, absolute, backslashed or newline-carrying path, then it is refused', () => {
    // `//evil.example` resolves to ANOTHER ORIGIN — the classic open redirect. A backslash is
    // read as a slash by several user agents, so `/\evil.example` is the same bug in a hat.
    expect(isSafeRedirectPath('//evil.example')).toBe(false);
    expect(isSafeRedirectPath('https://evil.example/x')).toBe(false);
    expect(isSafeRedirectPath('/\\evil.example')).toBe(false);
    expect(isSafeRedirectPath('products/no-leading-slash')).toBe(false);
    expect(isSafeRedirectPath('/ok\nLocation: https://evil.example')).toBe(false);
    expect(isSafeRedirectPath('/ok\r\nSet-Cookie: a=b')).toBe(false);
  });
});

describe('the read path`s hop ceiling', () => {
  it('given MAX_REDIRECT_HOPS, then it is the 3 the proxy promises (§2.3 item 4)', () => {
    expect(MAX_REDIRECT_HOPS).toBe(3);
  });
});
