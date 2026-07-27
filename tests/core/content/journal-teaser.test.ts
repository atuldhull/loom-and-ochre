import type { JournalPost } from '@repo/core';
import { formatJournalDate, JOURNAL_TEASER_COUNT, selectJournalTeaser } from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 13c §2.1 / §1.2 / FR-HOME-004 — the journal-teaser selection and date rules, PURE (no DB,
 * no network, no clock read — `now` is injected). The one adjudicated PRD conflict is proven in
 * code: three newest published, newest first, drafts and future-dated posts excluded.
 */

const NOW = new Date('2026-07-20T00:00:00.000Z');

function post(slug: string, publishedAt: string | null): JournalPost {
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

describe('selectJournalTeaser', () => {
  it('Given four published posts, When selected, Then the three newest render newest-first', () => {
    const posts = [
      post('oldest', '2026-01-12T09:00:00.000Z'),
      post('newest', '2026-06-24T09:00:00.000Z'),
      post('middle', '2026-03-07T09:00:00.000Z'),
      post('second', '2026-05-02T09:00:00.000Z'),
    ];
    expect(selectJournalTeaser(posts, NOW).map((p) => p.slug)).toEqual([
      'newest',
      'second',
      'middle',
    ]);
  });

  it('Given a draft (no publishedAt), When selected, Then it is excluded', () => {
    const posts = [post('draft', null), post('live', '2026-06-24T09:00:00.000Z')];
    expect(selectJournalTeaser(posts, NOW).map((p) => p.slug)).toEqual(['live']);
  });

  it('Given a future-dated post, When selected against now, Then it is not yet shown', () => {
    const posts = [
      post('future', '2026-12-31T09:00:00.000Z'),
      post('past', '2026-06-24T09:00:00.000Z'),
    ];
    expect(selectJournalTeaser(posts, NOW).map((p) => p.slug)).toEqual(['past']);
  });

  it('Given a post dated exactly now, When selected, Then it counts as published', () => {
    const posts = [post('boundary', NOW.toISOString())];
    expect(selectJournalTeaser(posts, NOW).map((p) => p.slug)).toEqual(['boundary']);
  });

  it('Given zero published posts, When selected, Then the result is empty (the module is absent)', () => {
    expect(selectJournalTeaser([post('draft', null)], NOW)).toEqual([]);
  });

  it('Given equal dates, When selected, Then the tie-break is deterministic by slug', () => {
    const posts = [
      post('bravo', '2026-06-24T09:00:00.000Z'),
      post('alpha', '2026-06-24T09:00:00.000Z'),
    ];
    expect(selectJournalTeaser(posts, NOW).map((p) => p.slug)).toEqual(['alpha', 'bravo']);
  });

  it('Given the default count, Then it is the three FR-HOME-004 asks for', () => {
    expect(JOURNAL_TEASER_COUNT).toBe(3);
  });
});

describe('formatJournalDate', () => {
  it('Given an ISO date, Then the label is the real day/month/year, never "recently"', () => {
    const formatted = formatJournalDate('2026-03-07T09:00:00.000Z');
    expect(formatted?.label).toBe('7 March 2026');
    expect(formatted?.machine).toBe('2026-03-07');
  });

  it('Given null, Then there is no dateline to render', () => {
    expect(formatJournalDate(null)).toBeNull();
  });

  it('Given an unparseable date, Then it degrades to null, never "Invalid Date"', () => {
    expect(formatJournalDate('not-a-date')).toBeNull();
  });
});
