import { describe, expect, it } from 'vitest';

import {
  coveredActionNames,
  entryById,
  entryForRoute,
  parseRunbookEntry,
  routeMatchScore,
  RunbookEntryInvalidError,
  uncoveredGuardedActions,
  type RunbookEntry,
} from '@repo/core/runbook';

/**
 * Phase 34e §6 — the PURE registry (no DB, no network, no fs). Route matching (most specific wins,
 * a documented default when nothing matches), `covers` aggregation, and — the one that keeps the
 * Runbook honest — a malformed entry is a BUILD-TIME FAILURE, never a silent drop.
 */

function makeEntry(overrides: Partial<RunbookEntry> & Pick<RunbookEntry, 'id'>): RunbookEntry {
  return {
    id: overrides.id,
    title: overrides.title ?? overrides.id,
    routes: overrides.routes ?? [],
    covers: overrides.covers ?? [],
    blocks: overrides.blocks ?? [{ kind: 'paragraph', text: 'body' }],
  };
}

const TODAY = makeEntry({ id: 'today', routes: ['/'] });
const ADD = makeEntry({ id: 'add-a-piece', routes: ['/products', '/products/new'] });
const PRICE = makeEntry({ id: 'change-a-price', routes: ['/products/*'], covers: ['product.updatePrice'] });
const SHIP = makeEntry({ id: 'ship-an-order', routes: ['/orders', '/orders/*'] });
const FALLBACK = makeEntry({ id: 'who-to-call', routes: ['*'] });
const ALL = [TODAY, ADD, PRICE, SHIP, FALLBACK];

describe('routeMatchScore: given a pattern and a path, when they match, then a specificity score', () => {
  it('matches `*` at the lowest score, so it only ever wins as the last resort', () => {
    expect(routeMatchScore('*', '/anything')).toBe(0);
    expect(routeMatchScore('*', '/')).toBe(0);
  });

  it('matches an exact path above a same-depth wildcard', () => {
    const exact = routeMatchScore('/orders', '/orders');
    const wildcard = routeMatchScore('/orders/*', '/orders/ORD-1');
    expect(exact).not.toBeNull();
    expect(wildcard).not.toBeNull();
    expect(exact as number).toBeGreaterThan(wildcard as number);
  });

  it('does not let `/x/*` match `/x` itself (the frontmatter lists both on purpose)', () => {
    expect(routeMatchScore('/products/*', '/products')).toBeNull();
    expect(routeMatchScore('/products/*', '/products/new')).not.toBeNull();
  });

  it('scores a deeper wildcard prefix above a shallower one', () => {
    const shallow = routeMatchScore('/orders/*', '/orders/ORD-1/lines') as number;
    const deep = routeMatchScore('/orders/ORD-1/*', '/orders/ORD-1/lines') as number;
    expect(deep).toBeGreaterThan(shallow);
  });
});

describe('entryForRoute: given the Console entries, when a route is asked for, then the right entry', () => {
  it('opens `today` on `/`', () => {
    expect(entryForRoute(ALL, '/')?.id).toBe('today');
  });

  it('opens a DIFFERENT, correct entry on `/orders` (AC-1)', () => {
    const entry = entryForRoute(ALL, '/orders');
    expect(entry?.id).toBe('ship-an-order');
    expect(entry?.id).not.toBe('today');
  });

  it('lets the most specific pattern win: `/products/new` is `add-a-piece`, not `change-a-price`', () => {
    // Both `/products/new` (exact) and `/products/*` match; the exact one wins.
    expect(entryForRoute(ALL, '/products/new')?.id).toBe('add-a-piece');
    // A deeper product path only the wildcard matches falls to `change-a-price`.
    expect(entryForRoute(ALL, '/products/indigo-fields')?.id).toBe('change-a-price');
  });

  it('falls back to the documented default (`*`) when nothing else matches', () => {
    expect(entryForRoute(ALL, '/taxonomy')?.id).toBe('who-to-call');
    expect(entryForRoute(ALL, '/some/unknown/place')?.id).toBe('who-to-call');
  });

  it('returns undefined only when there is no entry and no default at all', () => {
    expect(entryForRoute([TODAY], '/orders')).toBeUndefined();
  });
});

describe('entryById + coveredActionNames: aggregation across entries', () => {
  it('finds an entry by id, and undefined for an unknown id', () => {
    expect(entryById(ALL, 'change-a-price')?.title).toBe('change-a-price');
    expect(entryById(ALL, 'no-such-entry')).toBeUndefined();
  });

  it('aggregates `covers` across every entry, de-duplicated', () => {
    const entries = [
      makeEntry({ id: 'a', covers: ['product.updatePrice', 'piece.softDelete'] }),
      makeEntry({ id: 'b', covers: ['piece.softDelete', 'admin.unlockStudio'] }),
      makeEntry({ id: 'c', covers: [] }),
    ];
    const covered = coveredActionNames(entries);
    expect([...covered].sort((x, y) => x.localeCompare(y))).toStrictEqual([
      'admin.unlockStudio',
      'piece.softDelete',
      'product.updatePrice',
    ]);
  });
});

describe('uncoveredGuardedActions: the gate logic reads the registry, not a list (AC-3/AC-4)', () => {
  const actions = [
    { id: 'product.updatePrice', guarded: true },
    { id: 'piece.softDelete', guarded: true },
    { id: 'product.update', guarded: false },
  ];

  it('reports a GUARDED action that no entry covers', () => {
    const covered = coveredActionNames([makeEntry({ id: 'x', covers: ['product.updatePrice'] })]);
    expect(uncoveredGuardedActions(actions, covered)).toStrictEqual(['piece.softDelete']);
  });

  it('does NOT report an UNGUARDED action with no entry (§6)', () => {
    const covered = coveredActionNames([
      makeEntry({ id: 'x', covers: ['product.updatePrice', 'piece.softDelete'] }),
    ]);
    // `product.update` is unguarded and undocumented — that is fine.
    expect(uncoveredGuardedActions(actions, covered)).toStrictEqual([]);
  });

  it('bites on a FUTURE guarded action with no change to the logic (AC-4)', () => {
    const withFuture = [...actions, { id: 'refund.issue', guarded: true }];
    const covered = coveredActionNames([
      makeEntry({ id: 'x', covers: ['product.updatePrice', 'piece.softDelete'] }),
    ]);
    // The new guarded action appears the moment it is in the list — the logic named no ids.
    expect(uncoveredGuardedActions(withFuture, covered)).toStrictEqual(['refund.issue']);
  });
});

describe('parseRunbookEntry: given raw markdown, then a parsed entry — or a build-time failure', () => {
  const GOOD = [
    '---',
    'id: change-a-price',
    'title: Changing a price',
    "routes: ['/products', '/products/*']",
    "covers: ['product.updatePrice']",
    '---',
    'A price belongs to a Product.',
    '',
    'Before it saves:',
    '',
    '- It shows you the change in words.',
    '- It asks for your passkey.',
  ].join('\n');

  it('parses frontmatter and a tiny markdown body into paragraphs and lists', () => {
    const entry = parseRunbookEntry('change-a-price', GOOD);
    expect(entry.id).toBe('change-a-price');
    expect(entry.title).toBe('Changing a price');
    expect(entry.routes).toStrictEqual(['/products', '/products/*']);
    expect(entry.covers).toStrictEqual(['product.updatePrice']);
    expect(entry.blocks).toStrictEqual([
      { kind: 'paragraph', text: 'A price belongs to a Product.' },
      { kind: 'paragraph', text: 'Before it saves:' },
      { kind: 'list', items: ['It shows you the change in words.', 'It asks for your passkey.'] },
    ]);
  });

  it('throws when there is no frontmatter fence (never a silent drop)', () => {
    expect(() => parseRunbookEntry('x', 'just a body, no fence')).toThrow(RunbookEntryInvalidError);
  });

  it('throws when the frontmatter is not closed', () => {
    expect(() => parseRunbookEntry('x', '---\ntitle: X\nbody')).toThrow(RunbookEntryInvalidError);
  });

  it('throws when there is no title', () => {
    expect(() => parseRunbookEntry('x', '---\nid: x\n---\nbody')).toThrow(RunbookEntryInvalidError);
  });

  it('throws when the frontmatter id disagrees with the filename', () => {
    const raw = '---\nid: other\ntitle: X\n---\nbody';
    expect(() => parseRunbookEntry('x', raw)).toThrow(RunbookEntryInvalidError);
  });

  it('throws when `covers` names something that is not a domain.verb action', () => {
    const raw = "---\nid: x\ntitle: X\ncovers: ['not an action']\n---\nbody";
    expect(() => parseRunbookEntry('x', raw)).toThrow(RunbookEntryInvalidError);
  });

  it('throws when the body is empty (an empty help page helps no one)', () => {
    expect(() => parseRunbookEntry('x', '---\nid: x\ntitle: X\n---\n\n')).toThrow(
      RunbookEntryInvalidError,
    );
  });

  it('treats a missing or empty routes/covers as an empty array, not a failure', () => {
    const raw = '---\nid: who-to-call\ntitle: Who to call\nroutes: []\n---\nCall someone.';
    const entry = parseRunbookEntry('who-to-call', raw);
    expect(entry.routes).toStrictEqual([]);
    expect(entry.covers).toStrictEqual([]);
  });
});
