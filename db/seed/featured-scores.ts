import { featuredScore } from '@repo/core';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

import type { Tx } from '../human-codes';
import { product } from '../schema/catalogue';
import { review } from '../schema/engagement';
import { media } from '../schema/media';
import { collection, collectionMember } from '../schema/taxonomy';
import { seedToday } from './clock';
import { SEED_PRODUCTS, seedProductId } from './data/products';

/**
 * Phase 7B §2.2 — backfill `Product.featuredScore` for every seeded Product with the PURE
 * §6.5.2 function from `core/catalog/featured-score.ts`, never a re-implementation.
 *
 * Runs INSIDE the one seed transaction, after seedMedia/seedCollections/seedOrders, because
 * three of its inputs are read live from the rows those steps planted (the tree is the
 * truth, not a parallel in-memory derivation):
 *   #1 (+40) membership of an `isFeatured` Collection — Collection/CollectionMember (06c);
 *   #3 (+15) the full 8-shot Media recipe — Media (06c);
 *   #6 (+5)  >= 1 PUBLISHED Review — the Review table (5d; zero rows in the seed, so the
 *            live read honestly yields false everywhere today).
 * Component #7 (−15, MTO month capacity exhausted) waits for phase 36's capacity ledger —
 * `false` is passed, the branch contributes 0 (the 7A hand-off).
 *
 * The clock: `seedToday()` (db/seed/clock.ts — the ONLY seed file that reads the clock), so
 * the freshness component moves day to day exactly like `publishedAt` does (the 06b posture:
 * verify.ts asserts stable PROPERTIES of the scores, never raw values).
 *
 * ROUNDING, deliberately: the pure score is fractional (freshness decays continuously); the
 * `featuredScore` column is int per the 7B phase file, so the value is persisted
 * `Math.round`ed. The sub-point freshness order lost to rounding is recovered by the §6.5.2
 * #9 tie-break (`publishedAt DESC`), which sorts newer-first exactly as the fraction would.
 */

const FULL_RECIPE_ROLE_COUNT = 8; // canon §8.2 #9 — the locked 8-shot recipe

export async function seedFeaturedScores(
  tx: Tx,
  productIds: string[] = SEED_PRODUCTS.map((fixture) => seedProductId(fixture.slug)),
): Promise<void> {
  const productRows = await tx
    .select({
      id: product.id,
      availabilityType: product.availabilityType,
      storyHtml: product.storyHtml,
      publishedAt: product.publishedAt,
    })
    .from(product)
    .where(and(inArray(product.id, productIds), isNull(product.deletedAt)));

  // #1 — live: which seed Products sit in a Collection with isFeatured = true (DM-04 on the
  // Collection; CollectionMember is a join table with no deletedAt, PRD §20.4.3).
  const featuredMemberRows = await tx
    .select({ productId: collectionMember.productId })
    .from(collectionMember)
    .innerJoin(collection, eq(collectionMember.collectionId, collection.id))
    .where(
      and(
        inArray(collectionMember.productId, productIds),
        eq(collection.isFeatured, true),
        isNull(collection.deletedAt),
      ),
    );
  const featuredMemberIds = new Set(featuredMemberRows.map((row) => row.productId));

  // #3 — live: distinct Media roles per Product; the full recipe is all eight (canon §8.2 #9).
  const roleRows = await tx
    .select({
      ownerId: media.ownerId,
      roleCount: sql<number>`count(DISTINCT ${media.role})::int`,
    })
    .from(media)
    .where(
      and(
        eq(media.ownerType, 'PRODUCT'),
        inArray(media.ownerId, productIds),
        isNull(media.deletedAt),
      ),
    )
    .groupBy(media.ownerId);
  const fullRecipeIds = new Set(
    roleRows.filter((row) => row.roleCount === FULL_RECIPE_ROLE_COUNT).map((row) => row.ownerId),
  );

  // #6 — live: >= 1 PUBLISHED Review (NN-10: only real proof). Zero rows in the seed today.
  const reviewRows = await tx
    .select({ productId: review.productId })
    .from(review)
    .where(
      and(
        inArray(review.productId, productIds),
        eq(review.status, 'PUBLISHED'),
        isNull(review.deletedAt),
      ),
    );
  const reviewedIds = new Set(reviewRows.map((row) => row.productId));

  const now = seedToday();
  const scored = productRows.map((row) => ({
    id: row.id,
    score: Math.round(
      featuredScore({
        availabilityType: row.availabilityType,
        isMemberOfFeaturedCollection: featuredMemberIds.has(row.id),
        hasFullShotRecipe: fullRecipeIds.has(row.id),
        storyHtml: row.storyHtml,
        publishedAt: row.publishedAt,
        hasPublishedReview: reviewedIds.has(row.id),
        isMonthCapacityExhausted: false, // phase 36's capacity ledger does not exist yet
        now,
      }),
    ),
  }));

  if (scored.length === 0) return;

  // One statement, plain SQL: a VALUES join beats 42 round trips through the wsproxy.
  const valueRows = sql.join(
    scored.map((row) => sql`(${row.id}::uuid, ${row.score}::int)`),
    sql`, `,
  );
  await tx.execute(sql`
    UPDATE "Product" AS p
    SET "featuredScore" = v."score"
    FROM (VALUES ${valueRows}) AS v("id", "score")
    WHERE p."id" = v."id" AND p."featuredScore" <> v."score"
  `);
}
