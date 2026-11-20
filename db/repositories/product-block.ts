import type { CardImage, Currency, ProductBlockProjection, ProductCardView } from '@repo/core';
import { sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '../client';
import { DISPLAY_CURRENCY } from './display-currency';
import { CARD_ROW_SELECT, cardRowJoins, toCard, type CardRow } from './catalog-listing';

/**
 * The `productBlock` reads (phase 12D §2.3) — the ONE place a page body reaches live
 * commerce, split in two on purpose:
 *
 *  - `getShell(productId)`  — title, slug and hero image. Stable words-and-picture; it rides
 *    the page's 24-hour ISR static shell (PRD §18.5 R-1 permits this — it is not price and
 *    not availability).
 *  - `getCommerce(productId)` — the live price and availability badge, read PER REQUEST from
 *    the dynamic Suspense hole. NEVER baked into the static page: a Piece can sell in the
 *    next forty seconds and a cached "Available" on a sold one is NN-04-adjacent (§2.3).
 *
 * Both filter for VISIBILITY exactly as the PLP does (PUBLISHED, live, on a live leaf
 * Category) and both return `null` — never throw — for a missing / DRAFT / soft-deleted
 * Product, so a `productBlock` pointing at a deleted piece degrades to a quiet caption, never
 * a broken block and never a 500 (AC 4). The launch storefront is INR-only (D1), so the block
 * reads the INR price row.
 *
 * `getCommerce` reuses the PLP card's exact hydration (`CARD_ROW_SELECT` / `cardRowJoins` /
 * `toCard`) so the price string and the badge copy are byte-identical to every other card —
 * there is no second price formatter and no second badge table (§2.3). `toCard` throws on a
 * PUBLISHED Product with no INR price or no Media (both data-integrity breaches the phase-35
 * publish gate forbids); here that throw is caught and degraded to the caption rather than
 * 500-ing a policy page over one bad block.
 */


type Executor = Pick<typeof db, 'execute'>;

/** The static half: what the ISR shell may cache (title, link, image). */
export type ProductBlockShell = {
  readonly slug: string;
  readonly title: string;
  readonly image: CardImage;
};

/** The live half: what must be read per request (price string + availability badge). */
export type ProductBlockCommerce = {
  readonly price: string;
  /** The availability badge copy — `null` when the state carries none (canon §5.1). */
  readonly badge: string | null;
  readonly availabilityType: ProductCardView['availabilityType'];
  readonly isSold: boolean;
};

type ShellRow = {
  slug: string;
  title: string;
  publicId: string | null;
  altText: string | null;
  width: number | null;
  height: number | null;
  hex: string | null;
};

/** VISIBLE: PUBLISHED, not soft-deleted, on a live leaf Category (the PLP rule, §2.3). */
const VISIBLE_BLOCK = sql`p."status" = 'PUBLISHED'
    AND p."deletedAt" IS NULL
    AND EXISTS (SELECT 1 FROM "Category" c WHERE c."id" = p."categoryId" AND c."deletedAt" IS NULL)`;

export interface ProductBlockRepository {
  getShell(productId: string): Promise<ProductBlockShell | null>;
  getCommerce(productId: string): Promise<ProductBlockCommerce | null>;
}

export function createProductBlockRepository(database: Executor = db): ProductBlockRepository {
  return {
    async getShell(productId: string): Promise<ProductBlockShell | null> {
      const result = await database.execute(sql`
        SELECT
          p."slug"                  AS "slug",
          p."title"                 AS "title",
          img."cloudinaryPublicId"  AS "publicId",
          img."altText"             AS "altText",
          img."width"               AS "width",
          img."height"              AS "height",
          img."dominantHex"         AS "hex"
        FROM "Product" p
        LEFT JOIN LATERAL (
          -- The card's PRIMARY image: the HERO row, else the lowest position (the PLP rule).
          SELECT m."cloudinaryPublicId", m."altText", m."width", m."height", m."dominantHex"
          FROM "Media" m
          WHERE m."ownerType" = 'PRODUCT' AND m."ownerId" = p."id" AND m."deletedAt" IS NULL
          ORDER BY (m."role" = 'HERO') DESC, m."position" ASC, m."id" ASC
          LIMIT 1
        ) img ON TRUE
        WHERE p."id" = ${productId} AND ${VISIBLE_BLOCK}
        LIMIT 1
      `);
      const row = (result.rows as ShellRow[])[0];
      if (row === undefined) return null;
      // A live image is required to render a shell; a PUBLISHED Product without one is a data
      // breach (the publish gate forbids it) — degrade to the caption rather than an empty box.
      if (
        row.publicId === null ||
        row.altText === null ||
        row.width === null ||
        row.height === null
      ) {
        return null;
      }
      return {
        slug: row.slug,
        title: row.title,
        image: {
          cloudinaryPublicId: row.publicId,
          altText: row.altText,
          width: row.width,
          height: row.height,
          dominantHex: row.hex,
        },
      };
    },

    async getCommerce(productId: string): Promise<ProductBlockCommerce | null> {
      const result = await database.execute(sql`
        SELECT ${CARD_ROW_SELECT}
        FROM "Product" p
        ${cardRowJoins(DISPLAY_CURRENCY)}
        WHERE p."id" = ${productId} AND ${VISIBLE_BLOCK}
        LIMIT 1
      `);
      const row = (result.rows as CardRow[])[0];
      if (row === undefined) return null;
      let card: ProductCardView;
      try {
        card = toCard(row, DISPLAY_CURRENCY);
      } catch {
        // A PUBLISHED Product with no INR price or no Media — a data breach, not a reason to
        // 500 a policy page. Degrade the one block to its caption.
        return null;
      }
      return {
        price: card.price,
        badge: card.badge,
        availabilityType: card.availabilityType,
        isSold: card.isSold,
      };
    },
  };
}

/** The default instance on the pooled client — request-path reads (canon §8). */
export const productBlockRepository: ProductBlockRepository = createProductBlockRepository();

/**
 * The id of a VISIBLE Product by its slug (the PLP rule), or null. Used by the contact page to
 * show which piece an enquiry is about (`/pages/contact?ref=<slug>`); the slug is matched
 * exactly and never trusted beyond this read.
 */
export async function findVisibleProductIdBySlug(
  slug: string,
  database: Executor = db,
): Promise<string | null> {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 200) return null;
  const result = await database.execute(sql`
    SELECT p."id" AS "id" FROM "Product" p WHERE p."slug" = ${slug} AND ${VISIBLE_BLOCK} LIMIT 1
  `);
  const row = (result.rows as { id: string }[])[0];
  return row?.id ?? null;
}

// ── Phase 14c — the Journal Post batch read (block + rail + JSON-LD, ONE query) ──────────────

/**
 * A Sanity-supplied `productId` — Zod-validated as a uuid BEFORE it reaches a query (phase 14c
 * constraint 3). A malformed id is `UNAVAILABLE`, never a throw and never string-concatenated
 * into SQL. Zod 4's top-level `z.uuid()` is the validator.
 */
const productIdSchema = z.uuid();

/**
 * `findProductBlocks` (phase 14c §2B) — resolve EVERY `productId` a Journal Post references (its
 * body `productBlock`s AND its `relatedProductIds[]`) in ONE query, returning a Map the inline
 * block, the shop-the-story rail and the crawlable JSON-LD ItemList all read (SD-B: never a second
 * read, never an N+1). This is the LIVE, per-request read — the price and availability the block
 * shows are the Postgres row as of this request, never a cached or Sanity value (DM-10).
 *
 * It reuses the PLP card's exact hydration (`CARD_ROW_SELECT` / `cardRowJoins` / `toCard`) so the
 * price string and the badge copy are byte-identical to every other card — no second price
 * formatter, no second availability rule, no second badge table (phase 14c §3). `p."soldAt"` rides
 * the same one statement so the sold sub-line can be derived without a second round trip.
 *
 * Visibility is the PLP rule (`VISIBLE_BLOCK`): a deleted, unpublished or off-a-live-Category
 * Product yields no row → `UNAVAILABLE`. A PUBLISHED Product with no INR price row
 * (`CURRENCY_UNPRICED`) or no live Media makes `toCard` throw — caught and degraded to
 * `UNAVAILABLE`, never a 500 and never a converted price (constraint 1, §13.9). The launch
 * storefront is INR-only (D1); the currency is passed for the phase-26 seam, not converted here.
 */
export async function findProductBlocks(
  productIds: readonly string[],
  currency: Currency,
  database: Executor = db,
): Promise<Map<string, ProductBlockProjection>> {
  const result = new Map<string, ProductBlockProjection>();

  // Split the requested ids into the well-formed uuids we may query and everything else, which
  // is UNAVAILABLE without touching the database. Deduplicate so N references to one Product cost
  // one row, not N (the same block may appear inline and in the rail).
  const validIds = new Set<string>();
  for (const id of productIds) {
    if (result.has(id)) continue;
    if (productIdSchema.safeParse(id).success) {
      validIds.add(id);
    } else {
      result.set(id, { kind: 'UNAVAILABLE', productId: id });
    }
  }

  if (validIds.size > 0) {
    const idArray = sql`ARRAY[${sql.join(
      [...validIds].map((id) => sql`${id}`),
      sql`, `,
    )}]::uuid[]`;
    // ONE statement for N ids (AC 5). `soldAt` crosses as UTC text pinned to the instant — it must
    // never gain a time zone from the driver's local parse (the 4d IsoDateString posture).
    const rows = await database.execute(sql`
      SELECT ${CARD_ROW_SELECT},
        to_char(p."soldAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "soldAtText"
      FROM "Product" p
      ${cardRowJoins(currency)}
      WHERE p."id" = ANY(${idArray}) AND ${VISIBLE_BLOCK}
    `);
    const byId = new Map<string, CardRow & { soldAtText: string | null }>();
    for (const row of rows.rows as (CardRow & { soldAtText: string | null })[]) {
      byId.set(row.id, row);
    }

    for (const id of validIds) {
      const row = byId.get(id);
      if (row === undefined) {
        // No visible row: deleted, unpublished, or off a live Category → the quiet caption.
        result.set(id, { kind: 'UNAVAILABLE', productId: id });
        continue;
      }
      let card: ProductCardView;
      try {
        card = toCard(row, currency);
      } catch {
        // CURRENCY_UNPRICED (no INR price row) or a Media-less PUBLISHED Product — a data breach,
        // never a reason to 500 the post. Degrade the one block, keep the prose (§13.9).
        result.set(id, { kind: 'UNAVAILABLE', productId: id });
        continue;
      }
      result.set(id, {
        kind: 'LIVE',
        productId: id,
        card,
        soldOn: row.soldAtText === null ? null : new Date(row.soldAtText),
      });
    }
  }

  return result;
}
