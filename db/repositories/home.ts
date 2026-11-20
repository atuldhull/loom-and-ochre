import type { CategoryTileMedia, Currency, HomeRepository, HomeSpotlight, Media } from '@repo/core';
import { money } from '@repo/core';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

import { db } from '../client';
import { DISPLAY_CURRENCY } from './display-currency';

/**
 * The one implementation of `core/catalog`'s `HomeRepository` port (phase 13b §2.2). Reads
 * only — there is not one write path in this file.
 *
 * Two homepage reads no earlier repository covers:
 *  - `getMediaByIds` — the HERO module's `heroMediaId` (a Sanity-held reference to OUR uuid)
 *    resolved to the live `Media` row that owns the alt text (NN-03).
 *  - `getHomeSpotlight` — the §5.1.1 module-4 Product, resolved from the fallback chain, with
 *    its live INR price, its `Piece` (the honest flaw caption + `pieceCode`) and its two Media
 *    rows, in ONE round trip per candidate.
 *
 * The rules every read obeys:
 *  - DM-04: every table read — joins and subqueries included — filters `deletedAt IS NULL`.
 *  - Visibility: `status = 'PUBLISHED'` on a live leaf Category (the 07c/8b posture) — a
 *    SOLD_ARCHIVED one-of-one stays published, so it can still be the honest sold spotlight.
 *  - DM-01: money crosses as text off the driver, becomes `bigint` → `Money`, never a float.
 *    INR only this phase (the storefront default currency).
 */

type Executor = Pick<typeof db, 'execute'>;

const CURRENCY: Currency = DISPLAY_CURRENCY;

type MediaRow = {
  id: string;
  cloudinaryPublicId: string;
  ownerType: Media['ownerType'];
  ownerId: string;
  role: Media['role'];
  altText: string;
  width: number;
  height: number;
  dominantHex: string | null;
  zoomAssetPublicId: string | null;
  position: number;
  isVideo: boolean;
  videoDurationSec: number | null;
};

type SpotlightRow = {
  productId: string;
  slug: string;
  title: string;
  availabilityType: HomeSpotlight['availabilityType'];
  soldAt: string | null;
  hoursToMake: string | null;
  priceMinor: string | null;
  pieceCode: string | null;
  uniqueNotes: string | null;
  heroMedia: MediaRow | null;
  textureMacroMedia: MediaRow | null;
};

/** The polymorphic media SELECT list — the exact columns `Media` carries (canon §8.2 #9). */
const MEDIA_JSON = sql`jsonb_build_object(
  'id', m."id",
  'cloudinaryPublicId', m."cloudinaryPublicId",
  'ownerType', m."ownerType",
  'ownerId', m."ownerId",
  'role', m."role",
  'altText', m."altText",
  'width', m."width",
  'height', m."height",
  'dominantHex', m."dominantHex",
  'zoomAssetPublicId', m."zoomAssetPublicId",
  'position', m."position",
  'isVideo', m."isVideo",
  'videoDurationSec', m."videoDurationSec"
)`;

function toMedia(row: MediaRow): Media {
  return {
    id: row.id,
    cloudinaryPublicId: row.cloudinaryPublicId,
    ownerType: row.ownerType,
    ownerId: row.ownerId,
    role: row.role,
    altText: row.altText,
    width: row.width,
    height: row.height,
    dominantHex: row.dominantHex,
    zoomAssetPublicId: row.zoomAssetPublicId,
    position: row.position,
    isVideo: row.isVideo,
    videoDurationSec: row.videoDurationSec,
  };
}

export function createHomeRepository(database: Executor = db): HomeRepository {
  /**
   * Resolve ONE spotlight candidate matching `where`, taking the first by `orderBy`. Returns
   * null when nothing matches, when the object has no lead image, or when its default variant
   * has no live INR price (a data error omits the candidate — the page never 500s, §2.3).
   */
  async function loadSpotlight(where: SQL, orderBy: SQL): Promise<HomeSpotlight | null> {
    const result = await database.execute(sql`
      WITH p AS (
        SELECT
          pr."id"                AS "productId",
          pr."slug"              AS "slug",
          pr."title"             AS "title",
          pr."availabilityType"  AS "availabilityType",
          to_char(pr."soldAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "soldAt",
          pr."hoursToMake"::text AS "hoursToMake",
          dv."id"                AS "variantId",
          pce."id"               AS "pieceId",
          pce."pieceCode"        AS "pieceCode",
          pce."uniqueNotes"      AS "uniqueNotes",
          price."priceMinor"::text AS "priceMinor"
        FROM "Product" pr
        JOIN LATERAL (
          SELECT v."id"
          FROM "ProductVariant" v
          WHERE v."productId" = pr."id" AND v."deletedAt" IS NULL
          ORDER BY v."isDefault" DESC, v."position" ASC, v."id" ASC
          LIMIT 1
        ) dv ON TRUE
        LEFT JOIN LATERAL (
          SELECT vp."priceMinor"
          FROM "VariantPrice" vp
          WHERE vp."variantId" = dv."id" AND vp."currency" = ${CURRENCY}
            AND vp."deletedAt" IS NULL
          LIMIT 1
        ) price ON TRUE
        LEFT JOIN LATERAL (
          SELECT pce."id", pce."pieceCode", pce."uniqueNotes"
          FROM "Piece" pce
          WHERE pce."variantId" = dv."id" AND pce."deletedAt" IS NULL
          ORDER BY pce."createdAt" ASC, pce."id" ASC
          LIMIT 1
        ) pce ON TRUE
        WHERE ${where}
          AND pr."status" = 'PUBLISHED'
          AND pr."deletedAt" IS NULL
          AND EXISTS (
            SELECT 1 FROM "Category" c
            WHERE c."id" = pr."categoryId" AND c."deletedAt" IS NULL
          )
        ORDER BY ${orderBy}
        LIMIT 1
      )
      SELECT
        p."productId", p."slug", p."title", p."availabilityType", p."soldAt",
        p."hoursToMake", p."priceMinor", p."pieceCode", p."uniqueNotes",
        (
          -- The lead image: the HERO role first, else the first media by position (so a
          -- Product without a HERO shot still renders an image, never a broken box).
          SELECT ${MEDIA_JSON}
          FROM "Media" m
          WHERE m."deletedAt" IS NULL
            AND (
              (m."ownerType" = 'PRODUCT' AND m."ownerId" = p."productId")
              OR (m."ownerType" = 'PIECE' AND m."ownerId" = p."pieceId")
            )
          ORDER BY (m."role" = 'HERO') DESC, m."position" ASC, m."id" ASC
          LIMIT 1
        ) AS "heroMedia",
        (
          SELECT ${MEDIA_JSON}
          FROM "Media" m
          WHERE m."deletedAt" IS NULL
            AND m."role" = 'TEXTURE_MACRO'
            AND (
              (m."ownerType" = 'PRODUCT' AND m."ownerId" = p."productId")
              OR (m."ownerType" = 'PIECE' AND m."ownerId" = p."pieceId")
            )
          ORDER BY m."position" ASC, m."id" ASC
          LIMIT 1
        ) AS "textureMacroMedia"
      FROM p
    `);

    const row = (result.rows as unknown as SpotlightRow[])[0];
    if (row === undefined) return null;
    // No lead image or no live INR price ⇒ this candidate cannot render honestly; skip it and
    // let the caller fall through the chain (a missing image or price is an owner data error,
    // not a 500 — §2.3).
    if (row.heroMedia === null || row.priceMinor === null) return null;

    const isSold = row.availabilityType === 'SOLD_ARCHIVED';
    return {
      productId: row.productId,
      slug: row.slug,
      title: row.title,
      availabilityType: row.availabilityType,
      isSold,
      soldAt: row.soldAt === null ? null : new Date(row.soldAt),
      uniqueNotes: row.uniqueNotes,
      pieceCode: row.pieceCode,
      // hoursToMake is `numeric` — hours, not money (NN-10): a plain Number is correct here.
      hoursToMake: row.hoursToMake === null ? null : Number(row.hoursToMake),
      price: money(BigInt(row.priceMinor), CURRENCY),
      heroMedia: toMedia(row.heroMedia),
      textureMacroMedia: row.textureMacroMedia === null ? null : toMedia(row.textureMacroMedia),
    };
  }

  return {
    async getMediaByIds(ids: readonly string[]): Promise<readonly Media[]> {
      if (ids.length === 0) return [];
      const idArray = sql`ARRAY[${sql.join(
        ids.map((id) => sql`${id}`),
        sql`, `,
      )}]::uuid[]`;
      const result = await database.execute(sql`
        SELECT ${MEDIA_JSON} AS "media"
        FROM "Media" m
        WHERE m."id" = ANY(${idArray}) AND m."deletedAt" IS NULL
      `);
      return (result.rows as unknown as { media: MediaRow }[]).map((r) => toMedia(r.media));
    },

    async getProductSlugById(productId: string): Promise<string | null> {
      const result = await database.execute(sql`
        SELECT pr."slug" AS "slug"
        FROM "Product" pr
        WHERE pr."id" = ${productId}
          AND pr."status" = 'PUBLISHED'
          AND pr."deletedAt" IS NULL
          AND EXISTS (
            SELECT 1 FROM "Category" c
            WHERE c."id" = pr."categoryId" AND c."deletedAt" IS NULL
          )
        LIMIT 1
      `);
      const row = (result.rows as { slug: string }[])[0];
      return row === undefined ? null : row.slug;
    },

    async getHomeSpotlight(preferredProductId: string | null): Promise<HomeSpotlight | null> {
      // A one-of-one is identified by the existence of a `Piece` behind one of its variants.
      const pieceExists = sql`EXISTS (
        SELECT 1 FROM "ProductVariant" v2
        JOIN "Piece" pc2 ON pc2."variantId" = v2."id" AND pc2."deletedAt" IS NULL
        WHERE v2."productId" = pr."id" AND v2."deletedAt" IS NULL
      )`;

      // 1. The CMS pick — only if it resolves to a live one-of-one (sold or unsold).
      if (preferredProductId !== null && preferredProductId !== '') {
        const picked = await loadSpotlight(
          sql`pr."id" = ${preferredProductId} AND ${pieceExists}`,
          sql`pr."id" ASC`,
        );
        if (picked !== null) return picked;
      }

      // 2. The newest unsold ONE_OF_A_KIND.
      const unsold = await loadSpotlight(
        sql`pr."availabilityType" = 'ONE_OF_A_KIND'`,
        sql`pr."publishedAt" DESC NULLS LAST, pr."id" ASC`,
      );
      if (unsold !== null) return unsold;

      // 3. The most recently sold one-of-one, rendered honestly with the sold treatment.
      return loadSpotlight(
        sql`pr."availabilityType" = 'SOLD_ARCHIVED' AND ${pieceExists}`,
        sql`pr."soldAt" DESC NULLS LAST, pr."id" ASC`,
      );
    },

    async listProcessStills(limit: number): Promise<readonly Media[]> {
      // Phase 13c §2.3 — the PROCESS module's "how it is made" montage: one PROCESS-role still
      // per live, PUBLISHED Product, newest Product first. Distinct products (one shot each, so
      // the montage never repeats a piece), and only live leaves (the /shop visibility posture).
      if (limit <= 0) return [];
      const result = await database.execute(sql`
        SELECT ${MEDIA_JSON} AS "media"
        FROM "Product" pr
        JOIN LATERAL (
          SELECT m.*
          FROM "Media" m
          WHERE m."deletedAt" IS NULL
            AND m."role" = 'PROCESS'
            AND m."ownerType" = 'PRODUCT'
            AND m."ownerId" = pr."id"
          ORDER BY m."position" ASC, m."id" ASC
          LIMIT 1
        ) m ON TRUE
        WHERE pr."status" = 'PUBLISHED'
          AND pr."deletedAt" IS NULL
          AND EXISTS (
            SELECT 1 FROM "Category" c
            WHERE c."id" = pr."categoryId" AND c."deletedAt" IS NULL
          )
        ORDER BY pr."publishedAt" DESC NULLS LAST, pr."id" ASC
        LIMIT ${limit}
      `);
      return (result.rows as unknown as { media: MediaRow }[]).map((r) => toMedia(r.media));
    },

    async listCategoryTileMedia(): Promise<readonly CategoryTileMedia[]> {
      // Phase 13c §2.3 — one hero image per live L1 Category (depth = 1), keyed by slug so the
      // renderer joins it to ui/shell's CATEGORY_TREE. DM-10: the bytes are ours, from Postgres.
      // The hero is the Category's own `heroMediaId` when set; otherwise the lead image of the
      // newest published Product in that tradition (a leaf Category whose parent is this L1) — a
      // real photo of a real piece, never an icon. `null` when the tradition has no image yet.
      const result = await database.execute(sql`
        SELECT
          l1."slug" AS "slug",
          COALESCE(
            (
              SELECT ${MEDIA_JSON}
              FROM "Media" m
              WHERE m."id" = l1."heroMediaId" AND m."deletedAt" IS NULL
            ),
            (
              SELECT ${MEDIA_JSON}
              FROM "Product" pr
              JOIN "Category" leaf
                ON leaf."id" = pr."categoryId" AND leaf."parentId" = l1."id"
                AND leaf."deletedAt" IS NULL
              JOIN LATERAL (
                SELECT m.*
                FROM "Media" m
                WHERE m."deletedAt" IS NULL
                  AND m."ownerType" = 'PRODUCT'
                  AND m."ownerId" = pr."id"
                ORDER BY (m."role" = 'HERO') DESC, m."position" ASC, m."id" ASC
                LIMIT 1
              ) m ON TRUE
              WHERE pr."status" = 'PUBLISHED' AND pr."deletedAt" IS NULL
              ORDER BY pr."publishedAt" DESC NULLS LAST, pr."id" ASC
              LIMIT 1
            )
          ) AS "media"
        FROM "Category" l1
        WHERE l1."depth" = 1 AND l1."deletedAt" IS NULL
        ORDER BY l1."position" ASC, l1."id" ASC
      `);
      return (result.rows as unknown as { slug: string; media: MediaRow | null }[]).map((r) => ({
        slug: r.slug,
        heroMedia: r.media === null ? null : toMedia(r.media),
      }));
    },
  };
}

/** The default instance, on the pooled client — these are request-path reads (canon §8). */
export const homeRepository: HomeRepository = createHomeRepository();
