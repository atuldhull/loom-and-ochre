import { lastGoodKey } from '@repo/adapter-sanity/last-good';
import {
  mapCollectionEditorial,
  mapHomeModules,
  mapJournalPost,
  mapJournalPosts,
  mapPage,
} from '@repo/adapter-sanity/mapper';
import { isConfigured, redis } from '@repo/adapter-upstash/client';

import { seedCollectionEditorials } from '../sanity/seed/collections';
import { seedHomeModules } from '../sanity/seed/home-modules';
import { seedJournalPosts } from '../sanity/seed/journal';
import { seedPages } from '../sanity/seed/pages';

/**
 * `pnpm sanity:seed` (phase 12D §2.6).
 *
 * There is no real Sanity account — the hard rules keep Sanity on its honest UNCONFIGURED
 * default — so this seed does what a real publish-plus-webhook would leave behind: it WARMS the
 * last-good cache the storefront reads. Each raw document is run through the SAME `mapPage`
 * boundary a live read uses (the strict Zod shape + the DM-10 data guard), so what we cache is
 * exactly what the port would return, validated — never a hand-shaped object that could drift
 * from the real read path. It writes to the exact `lastGoodKey('PAGE', slug)` the reader reads
 * and the webhook deletes (12B/12C), so there is no second key scheme and no second fetch path.
 *
 * With Sanity dead/unconfigured, `getPage` then degrades to this warm cache and the nine pages
 * (12E closed the set: about/faq/care joined 12D's six) render their real copy (degraded, but
 * 200 — exactly AC 5). On the pure UNCONFIGURED default, where Upstash Redis is also unset,
 * there is nowhere to warm and the pages render the minimal fallback — the honest current
 * state, not a defect. Point `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` at a Redis
 * (or a local Redis-REST shim) and re-run to see the copy.
 *
 * Run with `--conditions=react-server` so the adapters' `import 'server-only'` resolves to the
 * empty stub (see the `sanity:seed` package script).
 */
async function main(): Promise<void> {
  if (!isConfigured) {
    console.log('sanity:seed — Upstash Redis is on its UNCONFIGURED default; nothing to warm.');
    console.log(
      '  The /pages/* routes will render the minimal fallback until a content store is reachable.',
    );
    console.log(
      '  Set UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN (a real Upstash, or a local',
    );
    console.log('  Redis-REST shim) and re-run to warm the nine pages into the last-good cache.');
    return;
  }

  for (const raw of seedPages) {
    // Validate + DM-10-guard exactly as a live read would, then cache the domain shape.
    const page = mapPage(raw);
    const key = lastGoodKey('PAGE', page.slug);
    await redis.set(key, JSON.stringify(page));
    const words = page.bodyPortableText.length;
    console.log(`  warmed ${key} — "${page.title}" (${String(words)} blocks)`);
  }
  console.log(`sanity:seed — warmed ${String(seedPages.length)} page(s) into the last-good cache.`);

  // Phase 13a — the six COLLECTION_EDITORIAL intros, keyed by OUR collectionId (FR-CMS-004),
  // validated through the SAME mapCollectionEditorial boundary a live read uses (DM-10).
  for (const raw of seedCollectionEditorials) {
    const doc = mapCollectionEditorial(raw);
    const key = lastGoodKey('COLLECTION_EDITORIAL', doc.collectionId);
    await redis.set(key, JSON.stringify(doc));
    console.log(`  warmed ${key} — "${doc.title}"`);
  }
  console.log(
    `sanity:seed — warmed ${String(seedCollectionEditorials.length)} collection editorial(s).`,
  );

  // Phase 13c — the home-module LIST (the ordered stack) and the JOURNAL_POST LIST (the teaser),
  // each keyed under `all` and validated through the SAME mapper a live read uses (DM-10). These
  // warm the exact keys `listHomeModules` / `listJournalPosts` read, so a dead Sanity degrades to
  // this last-good and the four editorial modules render (the 13c warm path).
  const homeKey = lastGoodKey('HOME_MODULE_LIST', 'all');
  await redis.set(homeKey, JSON.stringify(mapHomeModules(seedHomeModules)));
  console.log(`  warmed ${homeKey} — ${String(seedHomeModules.length)} home module(s)`);

  // `--no-journal`: the studio has not written its own posts yet, so warm an EMPTY list and skip
  // the demo persona's posts (they stay in the seed for the test suite).
  const journalSeed = process.argv.includes('--no-journal') ? [] : seedJournalPosts;
  const journalKey = lastGoodKey('JOURNAL_POST_LIST', 'all');
  await redis.set(journalKey, JSON.stringify(mapJournalPosts(journalSeed)));
  console.log(`  warmed ${journalKey} — ${String(journalSeed.length)} journal post(s)`);

  // Phase 14b — the per-slug JOURNAL_POST keys the post route (`getJournalPost(slug)`) reads. The
  // LIST above is the index (14a); a single long-read needs its own last-good, so warm each post at
  // `JOURNAL_POST:{slug}` through the SAME `mapJournalPost` boundary a live read + webhook would
  // leave behind. Without this the post route degrades to its minimal fallback even with a warm LIST.
  for (const raw of journalSeed) {
    const post = mapJournalPost(raw);
    const key = lastGoodKey('JOURNAL_POST', post.slug);
    await redis.set(key, JSON.stringify(post));
  }
  console.log(
    `sanity:seed — warmed ${String(journalSeed.length)} per-slug journal post(s) into the last-good cache.`,
  );
}

main().catch((error: unknown) => {
  console.error('sanity:seed failed:', error);
  process.exit(1);
});
