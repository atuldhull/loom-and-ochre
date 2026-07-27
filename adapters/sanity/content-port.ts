import 'server-only';

import type {
  CollectionEditorial,
  ContentPort,
  ContentResult,
  HomeModule,
  JournalPost,
  Page,
} from '@repo/core';

import { sanityFetch } from './client';
import { lastGoodKey, withLastGood } from './last-good';
import {
  mapCollectionEditorial,
  mapHomeModules,
  mapJournalPost,
  mapJournalPosts,
  mapPage,
} from './mapper';
import {
  COLLECTION_EDITORIAL_BY_ID,
  HOME_MODULES,
  JOURNAL_POST_BY_SLUG,
  JOURNAL_POSTS,
  PAGE_BY_SLUG,
} from './queries';

/**
 * adapters/sanity/content-port — the `ContentPort` implementation (phase 12B §2.1, §2.2).
 *
 * This is the vendor-facing edge of the pipe: GROQ query → 2 s-timeout fetch → strict Zod +
 * DM-10 mapping → last-good cache. Every method returns a `ContentResult` and NEVER throws,
 * because `withLastGood` swallows every failure into a degraded result (FR-CMS-006).
 *
 * A `null` from Sanity (no such document) is NOT an outage: the fetcher returns `null`, the
 * cache write-through succeeds, and the caller gets `{ data: null, degraded: false }`. Only a
 * thrown fetch/timeout/invalid-document turns into `degraded: true`.
 *
 * `getCollectionEditorial` is keyed by OUR Postgres uuid, never a slug (FR-CMS-004).
 */
export const sanityContentPort: ContentPort = {
  getPage(slug: string): Promise<ContentResult<Page>> {
    return withLastGood(lastGoodKey('PAGE', slug), async () => {
      const raw = await sanityFetch<unknown>(PAGE_BY_SLUG, { slug });
      return raw === null ? null : mapPage(raw);
    });
  },

  getJournalPost(slug: string): Promise<ContentResult<JournalPost>> {
    return withLastGood(lastGoodKey('JOURNAL_POST', slug), async () => {
      const raw = await sanityFetch<unknown>(JOURNAL_POST_BY_SLUG, { slug });
      return raw === null ? null : mapJournalPost(raw);
    });
  },

  listJournalPosts(): Promise<ContentResult<readonly JournalPost[]>> {
    return withLastGood(lastGoodKey('JOURNAL_POST_LIST', 'all'), async () => {
      const raw = await sanityFetch<unknown>(JOURNAL_POSTS);
      return mapJournalPosts(raw);
    });
  },

  getCollectionEditorial(collectionId: string): Promise<ContentResult<CollectionEditorial>> {
    return withLastGood(lastGoodKey('COLLECTION_EDITORIAL', collectionId), async () => {
      const raw = await sanityFetch<unknown>(COLLECTION_EDITORIAL_BY_ID, { collectionId });
      return raw === null ? null : mapCollectionEditorial(raw);
    });
  },

  listHomeModules(): Promise<ContentResult<readonly HomeModule[]>> {
    return withLastGood(lastGoodKey('HOME_MODULE_LIST', 'all'), async () => {
      const raw = await sanityFetch<unknown>(HOME_MODULES);
      return mapHomeModules(raw);
    });
  },
};
