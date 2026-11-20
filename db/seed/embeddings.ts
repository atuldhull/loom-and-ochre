import { createDeterministicEmbeddingAdapter } from '@repo/adapter-local/deterministic-embedding';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { sql } from 'drizzle-orm';

import type { Tx } from '../human-codes';
import { media } from '../schema/media';
import { productTag, tag } from '../schema/taxonomy';
import { SEED_PRODUCTS, seedProductId } from './data/products';

/**
 * Phase 10C §2.5 — backfill `Product.embedding` for EVERY seeded Product (the DRAFT and the
 * SOLD_ARCHIVED rows included: an archived painting needs an embedding so its own rail can
 * read "Close to the one that sold") through the ONE dev implementation of core/search's
 * `EmbeddingPort` (adapters/local — deterministic, no vendor, no network; PRD E-06 stays
 * open). This is the ONLY place an embedding is written today; the PDP never embeds on
 * render.
 *
 * Inputs are read LIVE from the rows the earlier seed steps planted (the featured-scores
 * posture — the tree is the truth, not a parallel in-memory derivation): the HERO Media's
 * `dominantHex` (null for the DRAFT, which 06c gives no Media) and the Product's live Tag
 * set as `type:slug` strings. Runs after seedMedia/seedProductTags, inside the one seed
 * transaction; `advanceHumanCodeSequences` stays last (06a).
 *
 * FIXTURE CONTRACT the 10C tests pin (change the adapter's weights or these fixtures' tags
 * and you re-cut this list deliberately): at similarity >= 0.75 within the same L1,
 *   - `kohbar-for-a-wedding-morning` has EXACTLY 3 qualifying neighbours (the rail fixture);
 *   - `lotus-pond-in-monsoon` has EXACTLY 2 (the provably-absent rail fixture);
 *   - `tree-of-life-giclee-no-3` (SOLD_ARCHIVED) has 3 available neighbours (the
 *     "Close to the one that sold" fixture).
 */
export async function seedEmbeddings(
  tx: Tx,
  productIds: string[] = SEED_PRODUCTS.map((fixture) => seedProductId(fixture.slug)),
): Promise<void> {
  const embedder = createDeterministicEmbeddingAdapter();

  const heroRows = await tx
    .select({ ownerId: media.ownerId, dominantHex: media.dominantHex })
    .from(media)
    .where(
      and(
        eq(media.ownerType, 'PRODUCT'),
        inArray(media.ownerId, productIds),
        eq(media.role, 'HERO'),
        isNull(media.deletedAt),
      ),
    );
  const hexByProductId = new Map(heroRows.map((row) => [row.ownerId, row.dominantHex]));

  const tagRows = await tx
    .select({ productId: productTag.productId, type: tag.type, slug: tag.slug })
    .from(productTag)
    .innerJoin(tag, eq(productTag.tagId, tag.id))
    .where(and(inArray(productTag.productId, productIds), isNull(tag.deletedAt)));
  const tagsByProductId = new Map<string, string[]>();
  for (const row of tagRows) {
    const list = tagsByProductId.get(row.productId) ?? [];
    list.push(`${row.type}:${row.slug}`);
    tagsByProductId.set(row.productId, list);
  }

  const embedded = await Promise.all(
    productIds.map(async (id) => ({
      id,
      vector: await embedder.embedProduct({
        dominantHex: hexByProductId.get(id) ?? null,
        tags: tagsByProductId.get(id) ?? [],
      }),
    })),
  );

  // One statement (the featured-scores posture: a VALUES join beats 43 wsproxy round trips),
  // and IS DISTINCT FROM so a re-seed that changes nothing touches no row (byte-identical
  // verify report, NFR-OPS-006).
  const valueRows = sql.join(
    embedded.map((row) => sql`(${row.id}::uuid, ${`[${row.vector.join(',')}]`}::vector(768))`),
    sql`, `,
  );
  await tx.execute(sql`
    UPDATE "Product" AS p
    SET "embedding" = v."embedding"
    FROM (VALUES ${valueRows}) AS v("id", "embedding")
    WHERE p."id" = v."id" AND p."embedding" IS DISTINCT FROM v."embedding"
  `);
}
