import type { ContentResult, HomeModule, JournalPost } from '@repo/core';
import { orderHomeModules, selectJournalTeaser } from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 13c §2.4 / AC 7 — the degradation contract, at the layer the homepage consumes it. The
 * Sanity port already returns a `ContentResult { data, degraded }` that NEVER throws (proven in
 * `last-good.test.ts`); this proves what the 13c home modules DO with each shape:
 *
 *   Sanity down + WARM last-good ⇒ `{ data: <words>, degraded: true }` ⇒ the editorial modules
 *     still render (the words survive an outage).
 *   Sanity down + COLD last-good ⇒ `{ data: null, degraded: true }` ⇒ the editorial modules are
 *     silently OMITTED — `orderHomeModules` yields `[]` and `selectJournalTeaser` yields `[]`, so
 *     the bands are absent with no error copy, and the commerce grid renders regardless.
 *
 * The consumers read `result.data ?? []`, so a degraded null is indistinguishable from "no such
 * document" — exactly the silent-omission §13.9 requires.
 */

const NOW = new Date('2026-07-20T00:00:00.000Z');

function homeModule(moduleType: HomeModule['moduleType'], order: number): HomeModule {
  return {
    moduleType,
    order,
    isHidden: false,
    heading: `Heading ${moduleType}`,
    bodyPortableText: [],
    heroMediaId: null,
    heroAltText: `Alt for ${moduleType}.`,
    relatedProductIds: [],
  };
}

function journalPost(slug: string, publishedAt: string): JournalPost {
  return {
    slug,
    title: `Story ${slug}`,
    dek: null,
    bodyPortableText: [],
    heroMediaId: null,
    heroAltText: `A photograph for ${slug}.`,
    publishedAt,
    seoTitle: null,
    seoDescription: null,
    relatedProductIds: [],
  };
}

describe('home modules under degradation (AC 7)', () => {
  it('Given Sanity down + a WARM cache, When the stack is ordered, Then the editorial modules still render', () => {
    const warm: ContentResult<readonly HomeModule[]> = {
      data: [homeModule('MAKER', 0), homeModule('JOURNAL', 1)],
      degraded: true,
    };
    const views = orderHomeModules(warm.data ?? []);
    expect(views.map((v) => v.type)).toEqual(['MAKER', 'JOURNAL_TEASER']);
  });

  it('Given Sanity down + a COLD cache, When the stack is ordered, Then no editorial module renders — no error, no empty band', () => {
    const cold: ContentResult<readonly HomeModule[]> = { data: null, degraded: true };
    expect(orderHomeModules(cold.data ?? [])).toEqual([]);
  });
});

describe('journal teaser under degradation (AC 7)', () => {
  it('Given Sanity down + a WARM cache, When the teaser is selected, Then the newest posts still render', () => {
    const warm: ContentResult<readonly JournalPost[]> = {
      data: [
        journalPost('newer', '2026-06-24T09:00:00.000Z'),
        journalPost('older', '2026-01-01T09:00:00.000Z'),
      ],
      degraded: true,
    };
    expect(selectJournalTeaser(warm.data ?? [], NOW).map((p) => p.slug)).toEqual([
      'newer',
      'older',
    ]);
  });

  it('Given Sanity down + a COLD cache, When the teaser is selected, Then it is empty — the module is absent (AC 1)', () => {
    const cold: ContentResult<readonly JournalPost[]> = { data: null, degraded: true };
    expect(selectJournalTeaser(cold.data ?? [], NOW)).toEqual([]);
  });
});
