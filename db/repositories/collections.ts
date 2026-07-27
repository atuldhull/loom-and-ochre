import type {
  Collection,
  CollectionCounts,
  CollectionDetail,
  CollectionRepository,
  CollectionSortKey,
  Currency,
  Media,
  ProductCardView,
} from '@repo/core';
import { CollectionMembersUnavailableError, collectionOrderByTerms, money } from '@repo/core';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

import { db } from '../client';
import { CARD_ROW_SELECT, cardRowJoins, toCard } from './catalog-listing';
import type { CardRow } from './catalog-listing';

/**
 * The one implementation of `core/catalog`'s `CollectionRepository` port (phase 13a §2.1).
 * Reads only — there is not one write path in this file.
 *
 * This file owns THE `getCollectionBySlug` (phase 4d's moved here and was re-shaped — "one
 * `getCollectionBySlug`, not two"). Members are read from `CollectionMember` for EVERY
 * Collection, rule-based or manual: phase 6 materialised the rule-based memberships and the
 * rule engine itself is phase 39's (§1.2 #4 — no rule evaluator here, ever).
 *
 * The rules every query obeys:
 *  - DM-04: every read of every table — joins included — filters `deletedAt IS NULL`.
 *    (`CollectionMember` is a composite-PK join table with no soft-delete trio, PRD §20.4.4 —
 *    the phase file's "deletedAt on the member" has no column to point at; membership dies
 *    with either end of the join. Flagged in the 13a report.)
 *  - Visibility: members are `status = 'PUBLISHED'`, live, on a live leaf Category — the
 *    same §2.3 predicate the PLP uses.
 *  - DM-01/DM-10: every count and price here is a Postgres read; money stays `bigint` minor
 *    units into `Money` (`fromPrice`) or leaves as the card's formatted string (`toCard`) —
 *    Sanity supplies words only, never a number.
 *  - Sold-last: `isSold ASC` leads under EVERY key, `curated` included, via
 *    `core/catalog/sort.ts`'s `collectionOrderByTerms` (canon §5.2, FR-PLP-006) — never
 *    re-implemented here.
 */

/** Anything with drizzle's `execute` — the pooled client, the unpooled one, or a transaction. */
type Executor = Pick<typeof db, 'execute'>;

/** The same §2.3 visibility predicate the PLP uses (alias `p` = the member Product). */
const VISIBLE = sql`p."status" = 'PUBLISHED'
    AND p."deletedAt" IS NULL
    AND EXISTS (SELECT 1 FROM "Category" c WHERE c."id" = p."categoryId" AND c."deletedAt" IS NULL)`;

// ── Row shapes (raw driver values: timestamptz → epoch-ms string via EXTRACT, int8 → string) ─

type CollectionRow = {
  id: string;
  slug: string;
  title: string;
  heroMediaId: string | null;
  startsAtMs: string | null;
  endsAtMs: string | null;
  isFeatured: boolean;
  robots: string;
  seoTitle: string | null;
  seoDescription: string | null;
  heroId: string | null;
  heroPublicId: string | null;
  heroOwnerType: string | null;
  heroOwnerId: string | null;
  heroRole: string | null;
  heroAltText: string | null;
  heroWidth: number | null;
  heroHeight: number | null;
  heroDominantHex: string | null;
  heroZoomAssetPublicId: string | null;
  heroPosition: number | null;
  heroIsVideo: boolean | null;
  heroVideoDurationSec: number | null;
};

type CountsRow = {
  memberCount: number;
  availableCount: number;
  fromPriceMinor: string | null;
};

type MemberCardRow = CardRow & { soldAtMs: string | null };

type SlugRow = { slug: string };

/** Epoch-ms string (from `EXTRACT(EPOCH FROM …) * 1000`) → Date; timestamps are not money. */
function toDate(epochMs: string | null): Date | null {
  return epochMs === null ? null : new Date(Number(epochMs));
}

const COLLECTION_SELECT: SQL = sql`
  col."id"             AS "id",
  col."slug"           AS "slug",
  col."title"          AS "title",
  col."heroMediaId"    AS "heroMediaId",
  (EXTRACT(EPOCH FROM col."startsAt") * 1000)::text AS "startsAtMs",
  (EXTRACT(EPOCH FROM col."endsAt") * 1000)::text   AS "endsAtMs",
  col."isFeatured"     AS "isFeatured",
  col."robots"         AS "robots",
  col."seoTitle"       AS "seoTitle",
  col."seoDescription" AS "seoDescription"`;

function toCollection(row: CollectionRow): Collection {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    heroMediaId: row.heroMediaId,
    startsAt: toDate(row.startsAtMs),
    endsAt: toDate(row.endsAtMs),
    isFeatured: row.isFeatured,
    robots: row.robots,
    seoTitle: row.seoTitle,
    seoDescription: row.seoDescription,
  };
}

function toHeroMedia(row: CollectionRow): Media | null {
  if (
    row.heroId === null ||
    row.heroPublicId === null ||
    row.heroOwnerType === null ||
    row.heroOwnerId === null ||
    row.heroRole === null ||
    row.heroAltText === null ||
    row.heroWidth === null ||
    row.heroHeight === null ||
    row.heroPosition === null ||
    row.heroIsVideo === null
  ) {
    return null;
  }
  return {
    id: row.heroId,
    cloudinaryPublicId: row.heroPublicId,
    ownerType: row.heroOwnerType as Media['ownerType'],
    ownerId: row.heroOwnerId,
    role: row.heroRole as Media['role'],
    altText: row.heroAltText,
    width: row.heroWidth,
    height: row.heroHeight,
    dominantHex: row.heroDominantHex,
    zoomAssetPublicId: row.heroZoomAssetPublicId,
    position: row.heroPosition,
    isVideo: row.heroIsVideo,
    videoDurationSec: row.heroVideoDurationSec,
  };
}

/**
 * `collectionOrderByTerms`' plan-as-data translated onto real columns — the same posture as
 * catalog-listing's `orderByClause`, extended with the two Collection-only columns
 * (`memberPosition` = `cm."position"`, `soldAt` = `p."soldAt"`). Directions and NULLS
 * placements are compile-time constants from the closed plan, never user input.
 */
function memberOrderByClause(sort: CollectionSortKey, newestBy: 'publishedAt' | 'soldAt'): SQL {
  const expressions: Record<string, SQL> = {
    isSold: sql`(p."availabilityType" = 'SOLD_ARCHIVED')`,
    memberPosition: sql`cm."position"`,
    soldAt: sql`p."soldAt"`,
    priceMinor: sql`vp."priceMinor"`,
    availabilityRank: sql`CASE p."availabilityType"
      WHEN 'ONE_OF_A_KIND' THEN 0 WHEN 'LIMITED_STOCK' THEN 1 WHEN 'MADE_TO_ORDER' THEN 2
      WHEN 'PRE_ORDER' THEN 3 ELSE 4 END`,
    publishedAt: sql`p."publishedAt"`,
    id: sql`p."id"`,
  };
  const terms = collectionOrderByTerms(sort, newestBy).map((term) => {
    const direction = term.direction === 'desc' ? ' DESC' : ' ASC';
    const nulls =
      term.nulls === undefined ? '' : term.nulls === 'last' ? ' NULLS LAST' : ' NULLS FIRST';
    return sql`${expressions[term.column]}${sql.raw(direction + nulls)}`;
  });
  return sql.join(terms, sql`, `);
}

export function createCollectionsRepository(database: Executor = db): CollectionRepository {
  return {
    // Served by uq_collection_slug; the hero joins through Collection.heroMediaId (DM-04 on
    // the Media row too — a soft-deleted hero renders as no hero, never a ghost).
    async getCollectionBySlug(slug: string): Promise<CollectionDetail | null> {
      const result = await database.execute(sql`
        SELECT ${COLLECTION_SELECT},
          hero."id"                 AS "heroId",
          hero."cloudinaryPublicId" AS "heroPublicId",
          hero."ownerType"          AS "heroOwnerType",
          hero."ownerId"            AS "heroOwnerId",
          hero."role"               AS "heroRole",
          hero."altText"            AS "heroAltText",
          hero."width"              AS "heroWidth",
          hero."height"             AS "heroHeight",
          hero."dominantHex"        AS "heroDominantHex",
          hero."zoomAssetPublicId"  AS "heroZoomAssetPublicId",
          hero."position"           AS "heroPosition",
          hero."isVideo"            AS "heroIsVideo",
          hero."videoDurationSec"   AS "heroVideoDurationSec"
        FROM "Collection" col
        LEFT JOIN "Media" hero
          ON hero."id" = col."heroMediaId" AND hero."deletedAt" IS NULL
        WHERE col."slug" = ${slug} AND col."deletedAt" IS NULL
        LIMIT 1
      `);
      const row = (result.rows as CollectionRow[])[0];
      if (row === undefined) return null;
      return { collection: toCollection(row), heroMedia: toHeroMedia(row) };
    },

    async listCollectionMembers(
      collectionId: string,
      options: {
        readonly sort: CollectionSortKey;
        readonly currency: Currency;
        readonly newestBy?: 'publishedAt' | 'soldAt';
      },
    ): Promise<readonly ProductCardView[]> {
      const newestBy = options.newestBy ?? 'publishedAt';
      let rows: MemberCardRow[];
      try {
        const result = await database.execute(sql`
          SELECT ${CARD_ROW_SELECT},
            (EXTRACT(EPOCH FROM p."soldAt") * 1000)::text AS "soldAtMs"
          FROM "CollectionMember" cm
          JOIN "Product" p ON p."id" = cm."productId"
          ${cardRowJoins(options.currency)}
          WHERE cm."collectionId" = ${collectionId} AND ${VISIBLE}
          ORDER BY ${memberOrderByClause(options.sort, newestBy)}
        `);
        rows = result.rows as MemberCardRow[];
      } catch (error) {
        // A named domain outcome (13a §2.6): the page renders the in-grid error region with
        // a real "Try again" link; the editorial band stays. Never a raw driver 500.
        throw new CollectionMembersUnavailableError(collectionId, error);
      }

      // §2.1: a SOLD_ARCHIVED member with a null soldAt (sold before the site existed) is
      // ORDERED by the publishedAt fallback above — log it once per read so the gap is
      // visible (the Sentry seam is phase 49; console.error is today's honest channel).
      if (newestBy === 'soldAt') {
        const missing = rows.filter(
          (row) => row.availabilityType === 'SOLD_ARCHIVED' && row.soldAtMs === null,
        );
        if (missing.length > 0) {
          console.error(
            `collections: ${String(missing.length)} SOLD_ARCHIVED member(s) of ${collectionId} ` +
              'have no soldAt — sorted by the publishedAt fallback (phase 13a §2.1).',
          );
        }
      }

      return rows.map((row) => toCard(row, options.currency));
    },

    // The §5.1.6 §3 meta strip, in ONE query: every number is a Postgres aggregate (DM-10,
    // NN-02 — true, never rounded, never "14+"). `fromPrice` is the minimum live
    // `VariantPrice` row in the presentment currency over the AVAILABLE members; a member
    // with no row in that currency contributes NULL and drops out of MIN — excluded, never
    // FX-converted (D1, CURRENCY_UNPRICED semantics without a throw: the clause is omitted).
    async getCollectionCounts(collectionId: string, currency: Currency): Promise<CollectionCounts> {
      const result = await database.execute(sql`
        SELECT
          COUNT(*)::int AS "memberCount",
          COUNT(*) FILTER (WHERE p."availabilityType" <> 'SOLD_ARCHIVED')::int AS "availableCount",
          MIN(pr."minPriceMinor") FILTER (WHERE p."availabilityType" <> 'SOLD_ARCHIVED')::text
            AS "fromPriceMinor"
        FROM "CollectionMember" cm
        JOIN "Product" p ON p."id" = cm."productId"
        LEFT JOIN LATERAL (
          SELECT MIN(vp."priceMinor") AS "minPriceMinor"
          FROM "ProductVariant" v
          JOIN "VariantPrice" vp
            ON vp."variantId" = v."id" AND vp."currency" = ${currency} AND vp."deletedAt" IS NULL
          WHERE v."productId" = p."id" AND v."deletedAt" IS NULL
        ) pr ON TRUE
        WHERE cm."collectionId" = ${collectionId} AND ${VISIBLE}
      `);
      const row = (result.rows as CountsRow[])[0];
      if (row === undefined) {
        return { memberCount: 0, availableCount: 0, fromPrice: null };
      }
      return {
        memberCount: row.memberCount,
        availableCount: row.availableCount,
        // DM-01: bigint text straight into Money — never through Number(), never rounded.
        fromPrice: row.fromPriceMinor === null ? null : money(BigInt(row.fromPriceMinor), currency),
      };
    },

    // 13b's homepage module read. §6.6.3 permits up to three featured Collections; this
    // returns ONE, deterministically: newest startsAt first (NULLS LAST), then newest
    // createdAt, then id ASC — the final term because the seed writes every Collection in
    // one transaction and `now()` is transaction-stable, so createdAt alone cannot break
    // the tie (flagged assumption, 13a §2.1).
    async getFeaturedCollection(): Promise<Collection | null> {
      const result = await database.execute(sql`
        SELECT ${COLLECTION_SELECT}
        FROM "Collection" col
        WHERE col."isFeatured" = true AND col."deletedAt" IS NULL
        ORDER BY col."startsAt" DESC NULLS LAST, col."createdAt" DESC, col."id" ASC
        LIMIT 1
      `);
      const row = (result.rows as CollectionRow[])[0];
      return row === undefined ? null : toCollection(row);
    },

    // The §5.1.6 §7 related-Categories row: the DISTINCT depth-1 slugs over the VISIBLE
    // members' leaf Categories. Slugs only — labels and hrefs come from ui/shell's frozen
    // CATEGORY_TREE at the call site, never a retyped tree.
    async listMemberL1CategorySlugs(collectionId: string): Promise<readonly string[]> {
      const result = await database.execute(sql`
        SELECT DISTINCT l1."slug" AS "slug"
        FROM "CollectionMember" cm
        JOIN "Product" p ON p."id" = cm."productId"
        JOIN "Category" leaf ON leaf."id" = p."categoryId" AND leaf."deletedAt" IS NULL
        JOIN "Category" l1 ON l1."id" = leaf."parentId" AND l1."deletedAt" IS NULL
        WHERE cm."collectionId" = ${collectionId} AND ${VISIBLE}
        ORDER BY l1."slug" ASC
      `);
      return (result.rows as SlugRow[]).map((row) => row.slug);
    },
  };
}

/** The default instance, on the pooled client — these are request-path reads (canon §8). */
export const collectionsRepository: CollectionRepository = createCollectionsRepository();
