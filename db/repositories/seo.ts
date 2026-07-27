import type { MediaRole } from '@repo/core';
import { sql } from 'drizzle-orm';

import { db } from '../client';

/**
 * The sitemap projection (phase 15b §2.2; PRD §17.5.1, §17.10 SD-1, canon §8 "repositories
 * return DOMAIN OBJECTS, never ORM rows").
 *
 * Reads only — there is not one write path in this file. It supplies exactly what the six
 * sitemap routes and the HTML `/sitemap` need and nothing else: slugs, real `updatedAt`
 * timestamps, and (for the image sitemap) the media a PDP actually renders.
 *
 * The rules every query obeys:
 *  - DM-04: every read of every table — joins and subqueries included — filters
 *    `deletedAt IS NULL`.
 *  - Visibility (the §2.3 predicate the PLP, the PDP and the Collection page already use):
 *    `status = 'PUBLISHED'`, never soft-deleted, and the one leaf Category is itself live.
 *    A `SOLD_ARCHIVED` Product is PUBLISHED and therefore IN (SD-1: sold stays indexed and
 *    stays in the sitemap — redirecting or hiding it is forbidden in writing, RD-5).
 *  - SM-2: `lastmod` is the entity's REAL `updatedAt`, read from the row. Nothing here ever
 *    reads the clock for a timestamp — `now` arrives as an argument, and only decides whether
 *    a dated Collection has opened yet.
 *  - SM-5: `zoomAssetPublicId` IS DELIBERATELY NOT SELECTED. The 2,000–4,000 px zoom asset is
 *    a UX asset, not an indexing target; putting it in the image sitemap hands Google a
 *    multi-megabyte crawl target per Piece and undoes phase 8c's work. A CI grep in
 *    `tests/ci/seo-guards.test.ts` keeps this file free of the name.
 *  - §2.2: a sitemap route must not run an unbounded query on an HTML request path. Every
 *    list read is paged (`PAGE_SIZE`) behind a hard page cap.
 */

/** Anything with drizzle's `execute` — the pooled client, the unpooled one, or a transaction. */
type Executor = Pick<typeof db, 'execute'>;

/** One page of rows per round trip; the catalogue is small, the ceiling is not the point. */
const PAGE_SIZE = 200;

/**
 * The hard stop on the paging loop. 200 × 250 = 50,000 URLs, which is exactly Google's
 * per-file limit — a catalogue that reaches it needs a split sitemap, not a longer loop.
 */
const MAX_PAGES = 250;

/** `the-sold-archive` is `noindex` at Collection level (canon §4.3, SD-7) — never in an XML file. */
const SOLD_ARCHIVE_SLUG = 'the-sold-archive';

/** One `/products/{slug}` row. */
export type SitemapProduct = {
  readonly slug: string;
  readonly updatedAt: Date;
};

/** One image the PDP actually renders. No zoom asset, by construction (SM-5). */
export type SitemapProductImage = {
  readonly cloudinaryPublicId: string;
  readonly role: MediaRole;
  readonly position: number;
  readonly isVideo: boolean;
};

/** One PDP with the media and the colour-criticality inputs the delivery URL needs. */
export type SitemapProductMedia = {
  readonly slug: string;
  readonly updatedAt: Date;
  readonly leafCategorySlug: string;
  /** `type:slug` strings — the shape `core/media`'s `isColourCritical` reads. */
  readonly tags: readonly string[];
  readonly media: readonly SitemapProductImage[];
};

/** One Category. `parentSlug` is `null` for an L1; the route composes the path. */
export type SitemapCategory = {
  readonly slug: string;
  readonly parentSlug: string | null;
  readonly title: string;
  readonly depth: 1 | 2;
  readonly updatedAt: Date;
};

/**
 * One Collection. `indexable` is the SAME predicate `/collections/[slug]` renders under: a
 * live, open, non-empty Collection whose `robots` column says `index, follow` and which is
 * not the sold archive. `isSoldArchive` is carried because the HTML sitemap lists that one
 * page deliberately (§17.3's own row) while no XML file ever may.
 */
export type SitemapCollection = {
  readonly slug: string;
  readonly title: string;
  readonly updatedAt: Date;
  readonly indexable: boolean;
  readonly isSoldArchive: boolean;
};

// ── Row shapes (raw driver values: timestamptz → epoch-ms text via EXTRACT) ────────────────

type SlugRow = { slug: string; updatedAtMs: string };

type MediaJson = {
  cloudinaryPublicId: string;
  role: MediaRole;
  position: number;
  isVideo: boolean;
};

type ProductMediaRow = SlugRow & {
  leafCategorySlug: string;
  tags: string[];
  media: MediaJson[];
};

type CategoryRow = {
  slug: string;
  parentSlug: string | null;
  title: string;
  depth: number;
  updatedAtMs: string;
};

type CollectionRow = {
  slug: string;
  title: string;
  updatedAtMs: string;
  robots: string;
  startsAtMs: string | null;
  memberCount: number;
};

/** Epoch-ms text (from `EXTRACT(EPOCH FROM …) * 1000`) → Date. A timestamp is not money. */
function toDate(epochMs: string): Date {
  return new Date(Number(epochMs));
}

/** The §2.3 visibility predicate, spelled once (alias `p` = the Product). */
const VISIBLE = sql`p."status" = 'PUBLISHED'
    AND p."deletedAt" IS NULL
    AND EXISTS (SELECT 1 FROM "Category" c WHERE c."id" = p."categoryId" AND c."deletedAt" IS NULL)`;

/** `updatedAt` as epoch-ms text, for any aliased table. */
const updatedAtMs = (alias: string): ReturnType<typeof sql.raw> =>
  sql.raw(`(EXTRACT(EPOCH FROM ${alias}."updatedAt") * 1000)::text`);

/**
 * Read every page of a paged query, in `slug` order, and stop at `MAX_PAGES`. Boring on
 * purpose: one round trip per page, no cursor, no cleverness on a read-only path.
 */
async function readAllPages<TRow>(
  readPage: (limit: number, offset: number) => Promise<TRow[]>,
): Promise<TRow[]> {
  const all: TRow[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const rows = await readPage(PAGE_SIZE, page * PAGE_SIZE);
    all.push(...rows);
    if (rows.length < PAGE_SIZE) return all;
  }
  return all;
}

export function createSeoRepository(database: Executor = db) {
  return {
    /**
     * Every published, non-deleted PDP — `SOLD_ARCHIVED` ones included (SD-1). A DRAFT, a
     * SCHEDULED and a soft-deleted Product are absent because they 404, and SEO-12 fails the
     * build on a sitemapped 404.
     */
    async listProducts(): Promise<readonly SitemapProduct[]> {
      const rows = await readAllPages<SlugRow>(async (limit, offset) => {
        const result = await database.execute(sql`
          SELECT p."slug" AS "slug", ${updatedAtMs('p')} AS "updatedAtMs"
          FROM "Product" p
          WHERE ${VISIBLE}
          ORDER BY p."slug" ASC
          LIMIT ${limit} OFFSET ${offset}
        `);
        return result.rows as SlugRow[];
      });
      return rows.map((row) => ({ slug: row.slug, updatedAt: toDate(row.updatedAtMs) }));
    },

    /**
     * The same PDP set, each with the media the page renders — `Product`-owned and
     * `Piece`-owned rows together, exactly as `/products/[slug]` composes them. Videos are
     * carried and filtered by the caller (a video still is not an `<image:loc>`).
     */
    async listProductMedia(): Promise<readonly SitemapProductMedia[]> {
      const rows = await readAllPages<ProductMediaRow>(async (limit, offset) => {
        const result = await database.execute(sql`
          SELECT
            p."slug"   AS "slug",
            ${updatedAtMs('p')} AS "updatedAtMs",
            cat."slug" AS "leafCategorySlug",
            COALESCE((
              SELECT jsonb_agg(t."type" || ':' || t."slug" ORDER BY t."type", t."slug")
              FROM "ProductTag" pt
              JOIN "Tag" t ON t."id" = pt."tagId" AND t."deletedAt" IS NULL
              WHERE pt."productId" = p."id"
            ), '[]'::jsonb) AS "tags",
            COALESCE((
              SELECT jsonb_agg(
                jsonb_build_object(
                  'cloudinaryPublicId', m."cloudinaryPublicId",
                  'role', m."role",
                  'position', m."position",
                  'isVideo', m."isVideo"
                )
                ORDER BY m."position" ASC, m."id" ASC
              )
              FROM "Media" m
              WHERE m."deletedAt" IS NULL
                AND (
                  (m."ownerType" = 'PRODUCT' AND m."ownerId" = p."id")
                  OR (m."ownerType" = 'PIECE' AND m."ownerId" IN (
                    SELECT pce."id"
                    FROM "Piece" pce
                    JOIN "ProductVariant" v
                      ON v."id" = pce."variantId" AND v."deletedAt" IS NULL
                    WHERE v."productId" = p."id" AND pce."deletedAt" IS NULL
                  ))
                )
            ), '[]'::jsonb) AS "media"
          FROM "Product" p
          JOIN "Category" cat ON cat."id" = p."categoryId" AND cat."deletedAt" IS NULL
          WHERE ${VISIBLE}
          ORDER BY p."slug" ASC
          LIMIT ${limit} OFFSET ${offset}
        `);
        return result.rows as ProductMediaRow[];
      });
      return rows.map((row) => ({
        slug: row.slug,
        updatedAt: toDate(row.updatedAtMs),
        leafCategorySlug: row.leafCategorySlug,
        tags: row.tags,
        media: row.media,
      }));
    },

    /**
     * The Category tree as flat rows (3 L1 + 10 L2 under AMENDMENT-02; the phase file's
     * "5 + 19" is the retired canon §4.1 taxonomy). `lastmod` is the LATER of the Category's
     * own `updatedAt` and the newest published Product inside it — a Category page's content
     * genuinely changes when a piece in it does, and SM-2 wants the real date, not the row's.
     */
    async listCategories(): Promise<readonly SitemapCategory[]> {
      const result = await database.execute(sql`
        SELECT
          c."slug"      AS "slug",
          parent."slug" AS "parentSlug",
          c."title"     AS "title",
          c."depth"     AS "depth",
          (EXTRACT(EPOCH FROM GREATEST(c."updatedAt", COALESCE((
            SELECT MAX(p."updatedAt")
            FROM "Product" p
            WHERE p."status" = 'PUBLISHED' AND p."deletedAt" IS NULL
              AND (
                p."categoryId" = c."id"
                OR p."categoryId" IN (
                  SELECT child."id" FROM "Category" child
                  WHERE child."parentId" = c."id" AND child."deletedAt" IS NULL
                )
              )
          ), c."updatedAt"))) * 1000)::text AS "updatedAtMs"
        FROM "Category" c
        LEFT JOIN "Category" parent
          ON parent."id" = c."parentId" AND parent."deletedAt" IS NULL
        WHERE c."deletedAt" IS NULL
          AND (c."depth" = 1 OR parent."id" IS NOT NULL)
        ORDER BY c."depth" ASC, c."position" ASC, c."slug" ASC
        LIMIT ${PAGE_SIZE}
      `);
      return (result.rows as CategoryRow[]).map((row) => ({
        slug: row.slug,
        parentSlug: row.parentSlug,
        title: row.title,
        depth: row.depth === 1 ? 1 : 2,
        updatedAt: toDate(row.updatedAtMs),
      }));
    },

    /** The newest published Product's `updatedAt` — the honest `lastmod` for `/shop`. */
    async getCatalogueUpdatedAt(): Promise<Date | null> {
      const result = await database.execute(sql`
        SELECT (EXTRACT(EPOCH FROM MAX(p."updatedAt")) * 1000)::text AS "updatedAtMs"
        FROM "Product" p
        WHERE ${VISIBLE}
      `);
      const row = (result.rows as { updatedAtMs: string | null }[])[0];
      return row === undefined || row.updatedAtMs === null ? null : toDate(row.updatedAtMs);
    },

    /**
     * Every live Collection, each carrying the SAME indexability decision
     * `/collections/[slug]` renders under. `now` is an argument so the pre-open rule is
     * testable without waiting for a clock.
     */
    async listCollections(now: Date = new Date()): Promise<readonly SitemapCollection[]> {
      const result = await database.execute(sql`
        SELECT
          col."slug"  AS "slug",
          col."title" AS "title",
          col."robots" AS "robots",
          (EXTRACT(EPOCH FROM col."startsAt") * 1000)::text AS "startsAtMs",
          (EXTRACT(EPOCH FROM GREATEST(col."updatedAt", COALESCE((
            SELECT MAX(p."updatedAt")
            FROM "CollectionMember" cm
            JOIN "Product" p ON p."id" = cm."productId"
            WHERE cm."collectionId" = col."id" AND ${VISIBLE}
          ), col."updatedAt"))) * 1000)::text AS "updatedAtMs",
          (
            SELECT COUNT(*)::int
            FROM "CollectionMember" cm
            JOIN "Product" p ON p."id" = cm."productId"
            WHERE cm."collectionId" = col."id" AND ${VISIBLE}
          ) AS "memberCount"
        FROM "Collection" col
        WHERE col."deletedAt" IS NULL
        ORDER BY col."slug" ASC
        LIMIT ${PAGE_SIZE}
      `);
      return (result.rows as CollectionRow[]).map((row) => {
        const startsAt = row.startsAtMs === null ? null : toDate(row.startsAtMs);
        // The route's own rule (13a): a Collection is PRE-OPEN when it has a start date and
        // either has not started or has no members; an empty Collection with no date 404s.
        const preOpen = startsAt !== null && (now < startsAt || row.memberCount === 0);
        const renders = row.memberCount > 0 && !preOpen;
        const isSoldArchive = row.slug === SOLD_ARCHIVE_SLUG;
        return {
          slug: row.slug,
          title: row.title,
          updatedAt: toDate(row.updatedAtMs),
          indexable: renders && !isSoldArchive && row.robots === 'index, follow',
          isSoldArchive,
        };
      });
    },
  };
}

export type SeoRepository = ReturnType<typeof createSeoRepository>;

export const seoRepository: SeoRepository = createSeoRepository();
