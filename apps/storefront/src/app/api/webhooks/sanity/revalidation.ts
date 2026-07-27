import { lastGoodKey } from '@repo/adapter-sanity/last-good';
import { z } from 'zod';

/**
 * The webhook body Zod boundary and the tag/last-good-key derivation (phase 12C §2 steps 3–4).
 *
 * DM-10 (canon §7.x, §4 rule 6): the webhook revalidates WORDS. It never reads, writes or
 * touches a price, a stock level, an Order or a Customer. So the schema keeps ONLY the five
 * projection fields it needs — `_id`, `_rev`, `_type`, and (per type) `slug` / `collectionId`
 * — and STRIPS everything else Sanity sends. A stripped body cannot smuggle a commercial key
 * into `payloadJson`: the webhook is structurally incapable of persisting a price.
 *
 * `slug` is accepted in BOTH shapes and normalised to the flat string, because a webhook we
 * cannot test against a real project must not depend on how it was configured. The reader's
 * GROQ projects `"slug": slug.current` (adapters/sanity/queries.ts), but 12A declares `slug`
 * as Sanity's `slug` TYPE, so a delivery with no GROQ projection sends the native
 * `{ _type: 'slug', current: 'about' }` object instead. Rejecting that as a 400 would be a
 * silent, unretried loss of every real PAGE/JOURNAL_POST revalidation — Sanity does not retry
 * a 4xx — recoverable only by hand-writing a projection in the webhook UI, which is not
 * something the owner can do on a Tuesday (_context.md §10). So we normalise instead.
 * Normalising, not widening: only `current` is read and the flat string is what reaches
 * `payloadJson`, so DM-10 is untouched.
 *
 * The normalised slug is what the last-good key is derived from, so the key the webhook DELs
 * matches the key the reader WROTE (keyed by slug, not by document id). `collectionId` is our
 * own Postgres uuid, carried as a plain string on the COLLECTION_EDITORIAL document (12A). A
 * missing `slug`/`collectionId` is not a 400 — only a missing `_id`, `_rev` or `_type` is
 * (§2 step 3) — it simply means the type-specific tag/key is not emitted.
 */
export const webhookBodySchema = z.object({
  _id: z.string().min(1),
  _rev: z.string().min(1),
  _type: z.string().min(1),
  slug: z
    .union([
      z.string().min(1),
      // Sanity's native slug value. Every other key on it is stripped, `current` alone survives.
      z.object({ current: z.string().min(1) }).transform((value) => value.current),
    ])
    .nullish()
    .transform((value) => value ?? null),
  collectionId: z
    .string()
    .min(1)
    .nullish()
    .transform((value) => value ?? null),
});

export type WebhookDocument = z.infer<typeof webhookBodySchema>;

export type RevalidationTargets = {
  /** `revalidateTag` targets (PRD §18.5). Order is irrelevant — the route treats them as a set. */
  readonly tags: readonly string[];
  /** The exact last-good Redis keys to DEL, from 12B's `lastGoodKey` — never hand-written. */
  readonly lastGoodKeys: readonly string[];
};

/**
 * The PRD §18.5 cache-tag table, in code. `content:{documentId}` is ALWAYS revalidated; each
 * document type adds its own tags and clears its own last-good keys.
 *
 * There is deliberately NO last-good key for `content:{documentId}` — the reader never caches
 * a document by its Sanity id; it caches PAGE/JOURNAL_POST by slug, COLLECTION_EDITORIAL by
 * our uuid, and the two lists by `all`. So the keys DELeted here are exactly the keys
 * `withLastGood` wrote (§2 step 4), derived — never guessed with a `KEYS`/`SCAN` wildcard.
 */
export function revalidationTargetsFor(doc: WebhookDocument): RevalidationTargets {
  // Phase 15c §2.3: `sitemap` joins the ALWAYS list. Words move dates — a `/pages/{slug}` and
  // a Journal post both carry a Sanity `_updatedAt` as their sitemap `<lastmod>` — and the
  // sitemap documents are cached under exactly this one tag by `lib/sitemap/documents.ts`.
  // Unconditional on purpose: a per-type list would be a second, drifting copy of the §18.5
  // table, and busting a tag whose bytes did not change costs one rebuild of a small XML file.
  //
  // THE GATE ABOVE THIS LINE IS THE POINT. This function is only ever reached from inside the
  // route's ALREADY-VERIFIED path (phase 12c: raw body read before parsing, HMAC compared with
  // `timingSafeEqual`, stale timestamps rejected, 401 with no `WebhookEvent` row and no
  // revalidation on any failure). An unsigned request revalidates NOTHING — `sitemap` included.
  // A webhook is a doorbell, never an authorisation.
  const tags: string[] = [`content:${doc._id}`, 'sitemap'];
  const lastGoodKeys: string[] = [];

  switch (doc._type) {
    case 'PAGE':
      if (doc.slug !== null) {
        tags.push(`page:${doc.slug}`);
        lastGoodKeys.push(lastGoodKey('PAGE', doc.slug));
      }
      break;

    case 'JOURNAL_POST':
      tags.push('journal', `journal:${doc._id}`);
      // A new/edited post changes both its own page and the list.
      lastGoodKeys.push(lastGoodKey('JOURNAL_POST_LIST', 'all'));
      if (doc.slug !== null) lastGoodKeys.push(lastGoodKey('JOURNAL_POST', doc.slug));
      break;

    case 'HOME_MODULE':
      tags.push('home');
      lastGoodKeys.push(lastGoodKey('HOME_MODULE_LIST', 'all'));
      break;

    case 'COLLECTION_EDITORIAL':
      if (doc.collectionId !== null) {
        tags.push(`collection:${doc.collectionId}`);
        lastGoodKeys.push(lastGoodKey('COLLECTION_EDITORIAL', doc.collectionId));
      }
      break;

    // An unknown document type still revalidates `content:{documentId}` and nothing more — a
    // harmless no-op tag, never a 400 (only a missing _id/_rev/_type is a 400).
    default:
      break;
  }

  return { tags, lastGoodKeys };
}
