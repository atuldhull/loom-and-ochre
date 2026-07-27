import type { JournalPost } from './types';

/**
 * core/content/journal-index — the pure selection + pagination behind `/journal` (phase 14a §2,
 * AC 1/AC 2/AC 3).
 *
 * Framework-free and PURE: no fetch, no clock read (the caller injects `now`), no React. The same
 * "published" rule the rest of the site uses (`selectJournalTeaser`, the homepage): `publishedAt`
 * is set AND is not in the future relative to the injected `now`. A draft (no date) and a
 * scheduled-but-not-yet post are both excluded — the index never leaks an unpublished story
 * (AC 1). The result is newest-first, ties broken by slug so ordering is deterministic.
 */

/** The index shows 12 posts per page (§2, AC 2). One constant so the rule has one number. */
export const JOURNAL_POSTS_PER_PAGE = 12;

/** Milliseconds since the epoch for a post's `publishedAt`, or `null` when absent/unparseable. */
function publishedAtMillis(post: JournalPost): number | null {
  if (post.publishedAt === null) return null;
  const millis = Date.parse(post.publishedAt);
  return Number.isNaN(millis) ? null : millis;
}

/**
 * Every published post, newest first (§2). Total and defensive: a post with no `publishedAt`, or
 * one dated in the future relative to `now`, is dropped; the result is a NEW array sorted
 * `publishedAt` DESC, ties broken by slug ASC. Never throws — one odd document must not blank the
 * index.
 */
export function selectPublishedJournalPosts(
  posts: readonly JournalPost[],
  now: Date,
): JournalPost[] {
  const nowMillis = now.getTime();
  return posts
    .filter((post) => {
      const millis = publishedAtMillis(post);
      return millis !== null && millis <= nowMillis;
    })
    .slice()
    .sort((a, b) => {
      const byDate = (publishedAtMillis(b) ?? 0) - (publishedAtMillis(a) ?? 0);
      if (byDate !== 0) return byDate;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
}

/** One page of the index: the requested slice, the total page count, and the clamped page number. */
export type JournalIndexPage = {
  /** The posts on THIS page, newest first (≤ `JOURNAL_POSTS_PER_PAGE`). */
  readonly posts: readonly JournalPost[];
  /** The requested page, clamped to `[1, pageCount]` (page count is at least 1 even when empty). */
  readonly page: number;
  /** Total number of pages over the published set — always ≥ 1. */
  readonly pageCount: number;
  /** Total published posts across all pages. */
  readonly total: number;
};

/**
 * Slice the published set into one page of `JOURNAL_POSTS_PER_PAGE` (§2, AC 2). Pure and total: a
 * requested page below 1 or past the end clamps into range, so a crawler-forged `?page=999` yields
 * the last page, never a crash and never an empty grid mid-catalogue. `pageCount` is at least 1 so
 * the launch state (0–2 posts) is still "page 1 of 1".
 */
export function paginatePublishedJournalPosts(
  published: readonly JournalPost[],
  requestedPage: number,
): JournalIndexPage {
  const total = published.length;
  const pageCount = Math.max(1, Math.ceil(total / JOURNAL_POSTS_PER_PAGE));
  const page = Math.min(Math.max(1, Math.trunc(requestedPage)), pageCount);
  const start = (page - 1) * JOURNAL_POSTS_PER_PAGE;
  const posts = published.slice(start, start + JOURNAL_POSTS_PER_PAGE);
  return { posts, page, pageCount, total };
}
