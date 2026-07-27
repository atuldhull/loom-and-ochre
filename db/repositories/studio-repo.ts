import type { Currency, ProductCardView } from '@repo/core';
import { sql } from 'drizzle-orm';

import { db } from '../client';
import { CARD_ROW_SELECT, cardRowJoins, toCard, type CardRow } from './catalog-listing';

/**
 * The `/studio` live-grid read (phase 14d §2D). Reads only — there is not one write path in this
 * file (this whole sub-phase is read-only).
 *
 * ONE Postgres round trip returns everything the page's commerce needs (AC 5):
 *  - **6 available Products** (newest first) for "her work, live",
 *  - **4 `SOLD_ARCHIVED` Products** (newest by `soldAt`) for the scrimmed sold-archive strip,
 *  - the **counts** the numbers strip may honestly show — `availableCount` and `soldCount` — over
 *    the WHOLE visible catalogue, not just the six/four shown (AC-ART-02: real figures only), and
 *  - the **L1 Categories her available work sits in**, DERIVED from the grid Products (AC-ART-01),
 *    never a hard-coded list — so the loop back into the catalogue by Category closes.
 *
 * The 3 recent Journal Posts the section also shows are Sanity content (DM-10 — words live in the
 * CMS), read through the existing content port on the page, NOT here: a repository never reaches
 * Sanity, and a price/availability never comes from it. "One read" here is the one product query.
 *
 * DM-10 / DM-01: prices and availability are Postgres, formatted to STRINGS by the shared `toCard`
 * (no `Money` object and no `bigint` crosses the RSC boundary; no FX at display time). It reuses the
 * PLP card's EXACT hydration (`CARD_ROW_SELECT` / `cardRowJoins` / `toCard`), so every price string
 * and badge is byte-identical to every other card — no second price formatter, no second
 * availability rule, no second badge table. INR only at launch (D1); the currency is a parameter
 * for the phase-26 seam.
 *
 * The rules the query obeys (the PLP posture, §2.3):
 *  - DM-04: every table read filters `deletedAt IS NULL`.
 *  - Visibility: `status = 'PUBLISHED'` on a live leaf Category. A SOLD_ARCHIVED one-of-one stays
 *    published, so it still appears in the honest sold strip.
 */

type Executor = Pick<typeof db, 'execute'>;

/** VISIBLE: PUBLISHED, not soft-deleted, on a live leaf Category (the PLP rule, §2.3). */
const VISIBLE = sql`p."status" = 'PUBLISHED'
    AND p."deletedAt" IS NULL
    AND EXISTS (SELECT 1 FROM "Category" c WHERE c."id" = p."categoryId" AND c."deletedAt" IS NULL)`;

/** One L1 Category link, derived from the Products in the live grid (never hard-coded, AC-ART-01). */
export type StudioCategoryLink = {
  readonly slug: string;
  readonly label: string;
};

/** The whole `/studio` commerce read: two grids, two honest counts, the derived Category links. */
export type StudioGrids = {
  /** Up to 6 available Products, newest first — "her work, live". */
  readonly available: readonly ProductCardView[];
  /** Up to 4 SOLD_ARCHIVED Products, newest by `soldAt` — the scrimmed sold-archive strip. */
  readonly sold: readonly ProductCardView[];
  /** The L1 Categories the AVAILABLE grid Products sit in, first-appearance order, deduped. */
  readonly categoryLinks: readonly StudioCategoryLink[];
  /** Real count of visible, unsold Products across the catalogue (numbers strip, AC-ART-02). */
  readonly availableCount: number;
  /** Real count of visible SOLD_ARCHIVED Products across the catalogue (numbers strip, AC-ART-02). */
  readonly soldCount: number;
};

const AVAILABLE_LIMIT = 6;
const SOLD_LIMIT = 4;

/** The row the UNION hands back: a card row plus the bucket, the counts and the L1 Category. */
type GridRow = CardRow & {
  bucket: 'AVAILABLE' | 'SOLD';
  availableCount: number;
  soldCount: number;
  categoryL1Slug: string | null;
  categoryL1Label: string | null;
};

export interface StudioRepository {
  getStudioGrids(currency: Currency): Promise<StudioGrids>;
}

export function createStudioRepository(database: Executor = db): StudioRepository {
  return {
    async getStudioGrids(currency: Currency): Promise<StudioGrids> {
      // ONE statement. `stats` counts the whole visible catalogue (the numbers strip's honest
      // figures); the two grid branches each LIMIT their bucket and carry a `row_number` (`ord`)
      // in the same order so the outer ORDER BY restores it after the UNION. Every branch joins
      // the L1 Category (leaf → parent) so "her work sits in" links are derived, not hard-coded.
      const result = await database.execute(sql`
        WITH stats AS (
          SELECT
            COUNT(*) FILTER (WHERE p."availabilityType" <> 'SOLD_ARCHIVED')::int AS "availableCount",
            COUNT(*) FILTER (WHERE p."availabilityType" = 'SOLD_ARCHIVED')::int  AS "soldCount"
          FROM "Product" p
          WHERE ${VISIBLE}
        ),
        grid AS (
          (
            SELECT ${CARD_ROW_SELECT},
              'AVAILABLE'::text AS "bucket",
              l1."slug"  AS "categoryL1Slug",
              l1."title" AS "categoryL1Label",
              row_number() OVER (ORDER BY p."publishedAt" DESC NULLS LAST, p."id" ASC) AS "ord"
            FROM "Product" p
            ${cardRowJoins(currency)}
            LEFT JOIN "Category" leaf ON leaf."id" = p."categoryId" AND leaf."deletedAt" IS NULL
            LEFT JOIN "Category" l1   ON l1."id" = leaf."parentId" AND l1."deletedAt" IS NULL
            WHERE ${VISIBLE} AND p."availabilityType" <> 'SOLD_ARCHIVED'
            ORDER BY p."publishedAt" DESC NULLS LAST, p."id" ASC
            LIMIT ${AVAILABLE_LIMIT}
          )
          UNION ALL
          (
            SELECT ${CARD_ROW_SELECT},
              'SOLD'::text AS "bucket",
              l1."slug"  AS "categoryL1Slug",
              l1."title" AS "categoryL1Label",
              row_number() OVER (ORDER BY p."soldAt" DESC NULLS LAST, p."id" ASC) AS "ord"
            FROM "Product" p
            ${cardRowJoins(currency)}
            LEFT JOIN "Category" leaf ON leaf."id" = p."categoryId" AND leaf."deletedAt" IS NULL
            LEFT JOIN "Category" l1   ON l1."id" = leaf."parentId" AND l1."deletedAt" IS NULL
            WHERE ${VISIBLE} AND p."availabilityType" = 'SOLD_ARCHIVED'
            ORDER BY p."soldAt" DESC NULLS LAST, p."id" ASC
            LIMIT ${SOLD_LIMIT}
          )
        )
        SELECT grid.*, stats."availableCount", stats."soldCount"
        FROM grid CROSS JOIN stats
        ORDER BY grid."bucket" ASC, grid."ord" ASC
      `);

      const rows = result.rows as unknown as GridRow[];

      const available: ProductCardView[] = [];
      const sold: ProductCardView[] = [];
      const categoryLinks: StudioCategoryLink[] = [];
      const seenCategorySlugs = new Set<string>();
      let availableCount = 0;
      let soldCount = 0;

      for (const row of rows) {
        availableCount = row.availableCount;
        soldCount = row.soldCount;
        let card: ProductCardView;
        try {
          card = toCard(row, currency);
        } catch {
          // A PUBLISHED Product with no INR price or no Media is a data-integrity breach the
          // phase-35 publish gate forbids — never a reason to 500 the story. Skip the one card;
          // the grid (and the page) still renders (§2D: a failing grid read omits the grids).
          continue;
        }
        if (row.bucket === 'AVAILABLE') {
          available.push(card);
          // AC-ART-01: the Category links are DERIVED from the available grid Products, deduped
          // in first-appearance order. An empty available grid ⇒ no links (omitted with it).
          if (
            row.categoryL1Slug !== null &&
            row.categoryL1Label !== null &&
            !seenCategorySlugs.has(row.categoryL1Slug)
          ) {
            seenCategorySlugs.add(row.categoryL1Slug);
            categoryLinks.push({ slug: row.categoryL1Slug, label: row.categoryL1Label });
          }
        } else {
          sold.push(card);
        }
      }

      return { available, sold, categoryLinks, availableCount, soldCount };
    },
  };
}

/** The default instance on the pooled client — request-path reads (canon §8). */
export const studioRepository: StudioRepository = createStudioRepository();
