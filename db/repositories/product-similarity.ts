import type { Currency, ProductCardView } from '@repo/core';
import { sql } from 'drizzle-orm';

import { db } from '../client';
import { DISPLAY_CURRENCY } from './display-currency';
import { CARD_ROW_SELECT, cardRowJoins, toCard, type CardRow } from './catalog-listing';

/**
 * The "similar pieces" read (phase 10C §2.3 — PRD §7.25 tiers 0–1, FR-PDP-016). Reads only;
 * returns DOMAIN objects (`ProductCardView` — the same card the PLP renders, hydrated by
 * the same shared `CARD_ROW_SELECT`/`toCard`, never a second implementation).
 *
 * The four rules §2.3 names, in order:
 *
 *  1. `<=>` is cosine DISTANCE, not similarity. "similarity >= 0.75" is therefore
 *     `embedding <=> $ref <= MAX_COSINE_DISTANCE` — written as distance everywhere, with
 *     the conversion in exactly one named constant below. Get this backwards and the rail
 *     returns the LEAST similar pieces while every naive test stays green; the
 *     near-vs-far ordering test in tests/db/similar-pieces.test.ts is the tripwire.
 *
 *  2. Candidate set: PUBLISHED, live (`deletedAt IS NULL`, live leaf Category — the 4d
 *     visibility posture), embedding NOT NULL, not the current Product, not
 *     `SOLD_ARCHIVED` (no sold Piece in any rail, ever — the phase file's absolute over
 *     §7.25's sold-sibling parenthetical), same L1 Category. A current Product whose own
 *     embedding is NULL returns `[]` — the rail is absent, not an error.
 *
 *  3. HNSW + a WHERE post-filters: `ORDER BY embedding <=> $ref LIMIT 3` with the
 *     candidate predicates can return FEWER than three rows even when three qualify,
 *     because the index walk stops after `LIMIT` rows and the filter then discards some.
 *     So the KNN subquery is a BARE top-`KNN_OVERFETCH` by distance (index-shaped, no
 *     WHERE), and the predicates apply OUTSIDE it, then `LIMIT $limit`.
 *
 *  4. Tier 0: the sibling (`siblingOfProductId`, in EITHER direction, up to 1 — §7.25),
 *     prepended when it qualifies (PUBLISHED, live, not sold — tier 0 has no similarity
 *     threshold and no same-L1 constraint), deduped against the vector matches, and the
 *     result still capped at `limit`.
 *
 * INR only this phase (the 9a posture — no non-INR presentment until phase 26).
 */

/** = similarity >= 0.75 (§7.25 tier 1). `<=>` returns cosine DISTANCE: 1 − similarity. */
const MAX_COSINE_DISTANCE = 0.25;

/**
 * §2.3 #3 — the bare KNN over-fetch depth. Comfortably past the launch catalogue (42
 * published paintings): every qualifying candidate is inside the top 30 by raw distance,
 * because qualifiers sit at distance <= 0.25 and unrelated rows cluster near 1.0.
 */
const KNN_OVERFETCH = 30;

const CURRENCY: Currency = DISPLAY_CURRENCY;

type Executor = Pick<typeof db, 'execute'>;

type RefRow = {
  id: string;
  embeddingText: string | null;
  l1Id: string | null;
  forwardSiblingId: string | null;
  reverseSiblingId: string | null;
};

type SimilarCardRow = CardRow & { distance: number };

export interface ProductSimilarityRepository {
  /**
   * The nearest `limit` qualifying candidates (tier 0 sibling first when it qualifies) —
   * or `[]` when FEWER than `limit` qualify: exactly-`limit`-or-nothing is FR-PDP-016's
   * honesty rule and it lives in the domain read, not just in the UI (a two-card rail is
   * unrepresentable). Also `[]` when the Product is missing, soft-deleted, or has no
   * embedding (§13.9 DEGRADED — absent, never an error).
   */
  findSimilarProducts(productId: string, limit: number): Promise<ProductCardView[]>;
}

export function createProductSimilarityRepository(
  database: Executor = db,
): ProductSimilarityRepository {
  async function fetchRef(productId: string): Promise<RefRow | null> {
    const result = await database.execute(sql`
      SELECT
        p."id" AS "id",
        p."embedding"::text AS "embeddingText",
        c."parentId" AS "l1Id",
        p."siblingOfProductId" AS "forwardSiblingId",
        (
          SELECT r."id" FROM "Product" r
          WHERE r."siblingOfProductId" = p."id" AND r."deletedAt" IS NULL
          ORDER BY r."id" ASC
          LIMIT 1
        ) AS "reverseSiblingId"
      FROM "Product" p
      JOIN "Category" c ON c."id" = p."categoryId" AND c."deletedAt" IS NULL
      WHERE p."id" = ${productId} AND p."deletedAt" IS NULL
      LIMIT 1
    `);
    return (result.rows as unknown as RefRow[])[0] ?? null;
  }

  async function fetchVectorMatches(ref: RefRow, limit: number): Promise<SimilarCardRow[]> {
    const result = await database.execute(sql`
      WITH knn AS (
        -- Rule 3: BARE nearest-${sql.raw(String(KNN_OVERFETCH))} by distance — no WHERE in
        -- here, so the HNSW walk is never post-filtered short. Predicates apply outside.
        SELECT c."id" AS "id", (c."embedding" <=> ${ref.embeddingText}::vector) AS "distance"
        FROM "Product" c
        ORDER BY c."embedding" <=> ${ref.embeddingText}::vector ASC
        LIMIT ${KNN_OVERFETCH}
      )
      SELECT ${CARD_ROW_SELECT},
        knn."distance" AS "distance"
      FROM knn
      JOIN "Product" p ON p."id" = knn."id"
      JOIN "Category" leaf ON leaf."id" = p."categoryId" AND leaf."deletedAt" IS NULL
      ${cardRowJoins(CURRENCY)}
      WHERE p."id" <> ${ref.id}
        AND p."status" = 'PUBLISHED'
        AND p."deletedAt" IS NULL
        AND p."embedding" IS NOT NULL
        AND p."availabilityType" <> 'SOLD_ARCHIVED'
        AND leaf."parentId" = ${ref.l1Id}
        AND knn."distance" <= ${MAX_COSINE_DISTANCE}
      ORDER BY knn."distance" ASC, p."id" ASC
      LIMIT ${limit}
    `);
    return result.rows as unknown as SimilarCardRow[];
  }

  async function fetchQualifyingSibling(
    ref: RefRow,
    siblingId: string,
  ): Promise<ProductCardView | null> {
    if (siblingId === ref.id) return null;
    const result = await database.execute(sql`
      SELECT ${CARD_ROW_SELECT}
      FROM "Product" p
      JOIN "Category" leaf ON leaf."id" = p."categoryId" AND leaf."deletedAt" IS NULL
      ${cardRowJoins(CURRENCY)}
      WHERE p."id" = ${siblingId}
        AND p."status" = 'PUBLISHED'
        AND p."deletedAt" IS NULL
        AND p."availabilityType" <> 'SOLD_ARCHIVED'
      LIMIT 1
    `);
    const row = (result.rows as unknown as CardRow[])[0];
    return row === undefined ? null : toCard(row, CURRENCY);
  }

  return {
    async findSimilarProducts(productId: string, limit: number): Promise<ProductCardView[]> {
      if (limit <= 0) return [];
      const ref = await fetchRef(productId);
      // Rule 2's last clause: no Product, or a NULL embedding, is an ABSENT rail — never
      // an error (§13.9 DEGRADED: the page renders, one module quietly missing).
      if (ref === null || ref.embeddingText === null) return [];

      const vectorRows = await fetchVectorMatches(ref, limit);
      const vectorCards = vectorRows.map((row) => toCard(row, CURRENCY));

      // Rule 4: tier 0 — forward direction wins; else the (deterministic) first reverse.
      const siblingId = ref.forwardSiblingId ?? ref.reverseSiblingId;
      const siblingCard = siblingId === null ? null : await fetchQualifyingSibling(ref, siblingId);
      const cards =
        siblingCard === null
          ? vectorCards
          : [siblingCard, ...vectorCards.filter((card) => card.id !== siblingCard.id)].slice(
              0,
              limit,
            );
      // FR-PDP-016: exactly `limit` or nothing — fewer qualifying candidates than the rail
      // holds means NO rail, and that decision is the domain's, not a rendering nicety.
      return cards.length < limit ? [] : cards;
    },
  };
}

/** The default instance on the pooled client — request-path reads (canon §8). */
export const productSimilarityRepository: ProductSimilarityRepository =
  createProductSimilarityRepository();
