import {
  JOURNAL_POSTS_PER_PAGE,
  paginatePublishedJournalPosts,
  selectPublishedJournalPosts,
  type JournalPost,
} from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 14a §5 / AC 1–3 — the /journal selection and pagination, PURE (no DB, no clock injected by
 * the caller). Proves the invariants the e2e exercises live, deterministically: unpublished and
 * future posts never appear; newest first; 12 per page with the 13th on page 2.
 */

const NOW = new Date('2026-07-18T00:00:00.000Z');

function post(slug: string, publishedAt: string | null): JournalPost {
  return {
    slug,
    title: `Post ${slug}`,
    dek: null,
    bodyPortableText: [],
    heroMediaId: null,
    heroAltText: 'a photo',
    publishedAt,
    seoTitle: null,
    seoDescription: null,
    relatedProductIds: [],
  };
}

/** N published posts dated one day apart ascending, so `p13` is the newest. */
function publishedRun(n: number): JournalPost[] {
  return Array.from({ length: n }, (_, index) =>
    post(`p${String(index + 1)}`, `2026-06-${String(index + 1).padStart(2, '0')}T09:00:00.000Z`),
  );
}

describe('selectPublishedJournalPosts — AC 1', () => {
  it('drops a draft (null publishedAt) and a future-dated post, keeps the rest newest-first', () => {
    const posts = [
      post('draft', null),
      post('future', '2027-01-01T09:00:00.000Z'),
      post('older', '2026-01-01T09:00:00.000Z'),
      post('newer', '2026-06-01T09:00:00.000Z'),
    ];
    const result = selectPublishedJournalPosts(posts, NOW);
    expect(result.map((p) => p.slug)).toEqual(['newer', 'older']);
  });

  it('breaks a date tie by slug so the order is deterministic', () => {
    const posts = [post('b', '2026-05-01T09:00:00.000Z'), post('a', '2026-05-01T09:00:00.000Z')];
    expect(selectPublishedJournalPosts(posts, NOW).map((p) => p.slug)).toEqual(['a', 'b']);
  });

  it('never throws on an unparseable date — it is simply dropped', () => {
    const posts = [post('bad', 'not-a-date'), post('good', '2026-05-01T09:00:00.000Z')];
    expect(selectPublishedJournalPosts(posts, NOW).map((p) => p.slug)).toEqual(['good']);
  });
});

describe('paginatePublishedJournalPosts — AC 2 / AC 3', () => {
  it('given 13 published, page 1 has 12 (newest lead) and page 2 has the 13th', () => {
    const published = selectPublishedJournalPosts(publishedRun(13), NOW);
    expect(JOURNAL_POSTS_PER_PAGE).toBe(12);

    const first = paginatePublishedJournalPosts(published, 1);
    expect(first.posts).toHaveLength(12);
    expect(first.pageCount).toBe(2);
    expect(first.total).toBe(13);
    expect(first.posts[0]?.slug).toBe('p13'); // the newest is the lead

    const second = paginatePublishedJournalPosts(published, 2);
    expect(second.posts.map((p) => p.slug)).toEqual(['p1']); // the 13th (oldest)
  });

  it('clamps an out-of-range page into [1, pageCount] rather than emptying the grid', () => {
    const published = selectPublishedJournalPosts(publishedRun(13), NOW);
    expect(paginatePublishedJournalPosts(published, 999).page).toBe(2);
    expect(paginatePublishedJournalPosts(published, 0).page).toBe(1);
  });

  it('the launch state (0–2 posts) is always page 1 of 1', () => {
    expect(paginatePublishedJournalPosts([], 1)).toMatchObject({ page: 1, pageCount: 1, total: 0 });
    const one = selectPublishedJournalPosts([post('only', '2026-05-01T09:00:00.000Z')], NOW);
    expect(paginatePublishedJournalPosts(one, 1)).toMatchObject({
      page: 1,
      pageCount: 1,
      total: 1,
    });
  });
});
