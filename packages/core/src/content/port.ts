import type { CollectionEditorial, ContentResult, HomeModule, JournalPost, Page } from './types';

/**
 * core/content/port — the `ContentPort` interface (phase 12B §2.1, canon §3 ports/adapters).
 *
 * `core/content` DEFINES this interface; `adapters/sanity` IMPLEMENTS it. The vendor's name
 * appears in `adapters/` and nowhere else, and this file imports no SDK and no GROQ string.
 *
 * These five signatures are imported by phases 13 and 14 — do NOT rename them, do NOT reorder
 * their arguments. Every method returns a `ContentResult` so the caller (12D) can render the
 * DEGRADED path when Sanity is down without the read ever throwing (FR-CMS-006, canon §13.9).
 *
 * `getCollectionEditorial` takes OUR Postgres uuid, never a slug (FR-CMS-004): Sanity
 * references our ids, it never owns them.
 */
export interface ContentPort {
  getPage(slug: string): Promise<ContentResult<Page>>;
  getJournalPost(slug: string): Promise<ContentResult<JournalPost>>;
  listJournalPosts(): Promise<ContentResult<readonly JournalPost[]>>;
  getCollectionEditorial(collectionId: string): Promise<ContentResult<CollectionEditorial>>;
  listHomeModules(): Promise<ContentResult<readonly HomeModule[]>>;
}
