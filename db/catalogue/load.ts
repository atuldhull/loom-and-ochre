import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import sharp from 'sharp';

import { dbUnpooled, pools } from '../client';
import type { Tx } from '../human-codes';
import { nextHumanCode } from '../human-codes';
import { piece, product } from '../schema/catalogue';
import { coa } from '../schema/fulfilment';
import { media } from '../schema/media';
import { setting } from '../schema/ops';
import { category, collection, collectionMember, productTag, tag } from '../schema/taxonomy';
import { seedTagId } from '../seed/data/tags';
import { seedCategoryId } from '../seed/data/categories';
import { SEED_PRODUCTS, seedProductId, seedVariantId, seedProducts } from '../seed/data/products';
import { seedProductTags } from '../seed/derive-tags';
import { seedEmbeddings } from '../seed/embeddings';
import { seedFeaturedScores } from '../seed/featured-scores';
import { seedId } from '../seed/ids';
import { CATALOGUE_PAINTINGS } from './paintings';
import type { CataloguePainting } from './paintings';

/**
 * `pnpm catalogue:load [sourceDir]` — put the studio's real paintings into the LOCAL database.
 *
 *  1. Prepares the photographs: for each painting, writes `.local-media/<publicId>.jpg` for the
 *     HERO (the full photograph) and its `-zoom` twin. `CLOUDINARY_CLOUD_NAME=local` serves them.
 *     Only REAL photographs are published: no detail shot is ever manufactured by cropping the
 *     hero (a crop of a small photo is a blurry, misleading "close-up"). Close-ups, backs and
 *     in-room shots are added as Preeti photographs them.
 *  2. In ONE transaction: adds the "Contemporary" category, upserts the paintings (product,
 *     variant, INR price, inventory, tags) through the seed's own writers, gives each a Piece
 *     and a COA with real sequence codes (kept on re-runs), writes the Media rows, ARCHIVES the
 *     demo seed products so only the real catalogue is on sale, and refreshes featured scores
 *     and embeddings for the paintings.
 *
 * Idempotent: run it again after editing paintings.ts and it updates in place.
 * Run `pnpm db:seed` first (categories, tags and Settings come from the seed).
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MEDIA_ROOT = path.join(REPO_ROOT, '.local-media');
const SOURCE_DIR = path.resolve(process.argv[2] ?? 'D:/loom-and-ochre-images/raw');

const publicIdFor = (slug: string, role: 'hero'): string =>
  `loom-and-ochre/catalogue/${slug}/${role}`;

type Prepared = {
  readonly painting: CataloguePainting;
  readonly hero: { readonly w: number; readonly h: number };
};

async function writeMaster(publicId: string, data: Buffer): Promise<void> {
  const file = path.join(MEDIA_ROOT, `${publicId}.jpg`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, data);
  await writeFile(path.join(MEDIA_ROOT, `${publicId}-zoom.jpg`), data);
}

async function preparePhotos(painting: CataloguePainting): Promise<Prepared> {
  const source = path.join(SOURCE_DIR, painting.image);
  const hero = await sharp(source).rotate().jpeg({ quality: 92 }).toBuffer({ resolveWithObject: true });
  await writeMaster(publicIdFor(painting.slug, 'hero'), hero.data);
  return { painting, hero: { w: hero.info.width, h: hero.info.height } };
}

/** The US price bands (core/catalog/facets `priceBandsFor('USD')`), as derived Tag rows. */
const USD_PRICE_BANDS: readonly { slug: string; label: string; belowUsd: number }[] = [
  { slug: 'usd-under-250', label: 'Under $250', belowUsd: 250 },
  { slug: 'usd-250-500', label: '$250–500', belowUsd: 500 },
  { slug: 'usd-500-1000', label: '$500–1,000', belowUsd: 1000 },
  { slug: 'usd-1000-2500', label: '$1,000–2,500', belowUsd: 2500 },
  { slug: 'usd-above-2500', label: 'Above $2,500', belowUsd: Number.POSITIVE_INFINITY },
];

function usdBandFor(painting: CataloguePainting): string {
  const usd = painting.variants[0]?.prices.find((price) => price.currency === 'USD');
  if (usd === undefined) throw new Error(`catalogue: ${painting.slug} has no USD price`);
  const dollars = Number(usd.priceMinor) / 100;
  const band = USD_PRICE_BANDS.find((entry) => dollars < entry.belowUsd);
  if (band === undefined) throw new Error(`catalogue: no USD band for ${painting.slug}`);
  return band.slug;
}

async function upsertUsdPriceBands(tx: Tx): Promise<void> {
  await tx
    .insert(tag)
    .values(
      USD_PRICE_BANDS.map((band) => ({
        id: seedTagId('price-band', band.slug),
        type: 'price-band' as const,
        slug: band.slug,
        label: band.label,
        isDerived: true,
      })),
    )
    .onConflictDoUpdate({ target: tag.id, set: { label: sql`excluded."label"` } });

  // A re-priced painting moves band: clear its USD band rows, then attach the current one.
  const usdTagIds = USD_PRICE_BANDS.map((band) => seedTagId('price-band', band.slug));
  const paintingIds = CATALOGUE_PAINTINGS.map((painting) => seedProductId(painting.slug));
  await tx
    .delete(productTag)
    .where(and(inArray(productTag.productId, paintingIds), inArray(productTag.tagId, usdTagIds)));
  await tx.insert(productTag).values(
    CATALOGUE_PAINTINGS.map((painting) => ({
      productId: seedProductId(painting.slug),
      tagId: seedTagId('price-band', usdBandFor(painting)),
    })),
  );
}

async function upsertContemporaryCategory(tx: Tx): Promise<void> {
  const rows = [
    { slug: 'contemporary', title: 'Contemporary', parentId: null, depth: 1, position: 3 },
    {
      slug: 'contemporary-portraits',
      title: 'Portraits',
      parentId: seedCategoryId('contemporary'),
      depth: 2,
      position: 0,
    },
  ];
  // The studio paints Pichwai, not Kalamkari: retitle the L1 (slug unchanged).
  await tx.update(category).set({ title: 'Pichwai' }).where(eq(category.slug, 'pichwai-kalamkari'));
  for (const row of rows) {
    await tx
      .insert(category)
      .values({ id: seedCategoryId(row.slug), heroMediaId: null, ...row })
      .onConflictDoUpdate({
        target: category.id,
        set: { title: sql`excluded."title"`, position: sql`excluded."position"` },
      });
  }
}

/**
 * The studio's real identity. Values the owner has not given yet are SOFT-DELETED rather than
 * left as the demo persona's — a missing row hides that module, an invented value would be shown.
 */
const STUDIO_SETTINGS: readonly { key: string; valueJson: unknown }[] = [
  { key: 'brandName', valueJson: 'PREETISINGHARTS' },
  { key: 'legalEntityName', valueJson: 'PREETISINGHARTS (sole proprietorship)' },
  { key: 'humanCodePrefix', valueJson: 'PSA' },
  { key: 'artisanName', valueJson: 'Preeti Singh' },
  { key: 'studioEmail', valueJson: 'hello@preetisingharts.com' },
  {
    key: 'studioHoursLine',
    valueJson: 'I answer every message myself within one working day, Monday to Saturday, US Eastern Time.',
  },
];
const STUDIO_SETTINGS_NOT_YET_GIVEN = [
  'studioTown',
  'artisanYearsPractising',
  'artisanOneLine',
  'artisanPortraitMediaId',
  'businessAddress',
  'taxId',
  'studioPostalAddress',
];

async function applyStudioProfile(tx: Tx): Promise<void> {
  for (const row of STUDIO_SETTINGS) {
    await tx
      .insert(setting)
      .values({
        id: seedId('setting', row.key),
        key: row.key,
        valueJson: row.valueJson,
        scope: 'GLOBAL',
        updatedBy: null,
      })
      .onConflictDoUpdate({
        target: [setting.key, setting.scope],
        set: { valueJson: sql`excluded."valueJson"`, deletedAt: null },
      });
  }
  await tx
    .update(setting)
    .set({ deletedAt: new Date() })
    .where(
      and(
        inArray(setting.key, STUDIO_SETTINGS_NOT_YET_GIVEN),
        eq(setting.scope, 'GLOBAL'),
        isNull(setting.deletedAt),
      ),
    );
}

async function upsertPiecesAndCoas(tx: Tx): Promise<void> {
  for (const painting of CATALOGUE_PAINTINGS) {
    const spec = painting.piece;
    if (spec === null) continue;
    const pieceId = seedId('piece', `catalogue:${painting.slug}`);
    const coaId = seedId('coa', `catalogue:${painting.slug}`);
    const existing = await tx
      .select({ id: piece.id, pieceCode: piece.pieceCode })
      .from(piece)
      .where(eq(piece.id, pieceId));

    // A piece minted under an older prefix gets fresh codes under the studio's own.
    const stale = existing[0] !== undefined && !existing[0].pieceCode.startsWith('PSA-');
    if (stale) {
      await tx.update(piece).set({ coaId: null }).where(eq(piece.id, pieceId));
      await tx.delete(coa).where(eq(coa.id, coaId));
      await tx.delete(piece).where(eq(piece.id, pieceId));
    }

    if (existing.length === 0 || stale) {
      await tx.insert(piece).values({
        id: pieceId,
        variantId: seedVariantId(painting.slug, 'unframed'),
        pieceCode: await nextHumanCode(tx, 'PIECE'),
        uniqueDimensionsMmJson: spec.dimensionsMm,
        uniqueNotes: spec.uniqueNotes,
        madeOn: null,
        photographedOn: null,
      });
      await tx.insert(coa).values({
        id: coaId,
        pieceId,
        coaNumber: await nextHumanCode(tx, 'COA'),
        pdfAssetId: null,
        issuedAt: null,
        signedBy: null,
        orderId: null,
      });
      await tx.update(piece).set({ coaId }).where(eq(piece.id, pieceId));
    } else {
      await tx
        .update(piece)
        .set({ uniqueDimensionsMmJson: spec.dimensionsMm, uniqueNotes: spec.uniqueNotes })
        .where(eq(piece.id, pieceId));
    }
  }
}

async function upsertMedia(tx: Tx, prepared: readonly Prepared[]): Promise<void> {
  // Retire any manufactured detail crop an earlier version of this loader published.
  await tx
    .update(media)
    .set({ deletedAt: new Date() })
    .where(
      and(
        inArray(
          media.id,
          prepared.map(({ painting }) => seedId('media', `catalogue:${painting.slug}:TEXTURE_MACRO`)),
        ),
        isNull(media.deletedAt),
      ),
    );

  const rows = prepared.flatMap(({ painting, hero }) =>
    ([['HERO', 'hero', painting.heroAlt, hero]] as const).map(([role, segment, altText, dims], position) => ({
      id: seedId('media', `catalogue:${painting.slug}:${role}`),
      cloudinaryPublicId: publicIdFor(painting.slug, segment),
      ownerType: 'PRODUCT' as const,
      ownerId: seedProductId(painting.slug),
      role,
      altText,
      width: dims.w,
      height: dims.h,
      dominantHex: painting.dominantHex,
      zoomAssetPublicId: `${publicIdFor(painting.slug, segment)}-zoom`,
      position,
      isVideo: false,
      videoDurationSec: null,
    })),
  );
  await tx
    .insert(media)
    .values(rows)
    .onConflictDoUpdate({
      target: media.id,
      set: {
        cloudinaryPublicId: sql`excluded."cloudinaryPublicId"`,
        altText: sql`excluded."altText"`,
        width: sql`excluded."width"`,
        height: sql`excluded."height"`,
        dominantHex: sql`excluded."dominantHex"`,
        zoomAssetPublicId: sql`excluded."zoomAssetPublicId"`,
        position: sql`excluded."position"`,
      },
    });
}

/**
 * The launch Collections, re-pointed at the real paintings: members replaced, a hero photograph
 * taken from one of the paintings, and `isFeatured` (the home-page rails) set to what the real
 * catalogue can actually fill.
 */
const COLLECTIONS: readonly {
  slug: string;
  isFeatured: boolean;
  heroSlug: string | null;
  members: readonly string[];
}[] = [
  {
    slug: 'new-arrivals',
    isFeatured: true,
    heroSlug: 'krishna-with-the-gopis',
    members: CATALOGUE_PAINTINGS.map((painting) => painting.slug),
  },
  {
    slug: 'one-of-one',
    isFeatured: true,
    heroSlug: 'tree-of-life-with-peacocks',
    members: [
      'tree-of-life-with-peacocks',
      'navdurga-nine-forms',
      'dashavatar-ten-panels',
      'vishnu-on-the-serpent',
      'saraswati-on-the-lotus',
      'saraswati-in-line',
      'krishna-with-the-gopis',
      'the-big-fish-gond',
      'elephant-under-the-tree',
      'lotuses-in-the-window',
      'the-buddha-at-rest',
    ],
  },
  {
    slug: 'gifts-for-a-new-home',
    isFeatured: true,
    heroSlug: 'lotuses-in-the-window',
    members: [
      'tree-of-life-with-peacocks',
      'lotuses-in-the-window',
      'krishna-with-the-gopis',
      'elephant-under-the-tree',
      'dashavatar-ten-panels',
      'vishnu-on-the-serpent',
    ],
  },
  { slug: 'gifts-under-3000', isFeatured: false, heroSlug: null, members: [] },
  { slug: 'the-sold-archive', isFeatured: false, heroSlug: null, members: [] },
  { slug: 'made-to-order', isFeatured: false, heroSlug: null, members: [] },
];

async function upsertCollections(tx: Tx, prepared: readonly Prepared[]): Promise<void> {
  // A rupee-banded title means nothing to a US buyer.
  await tx.update(collection).set({ title: 'Smaller Works' }).where(eq(collection.slug, 'gifts-under-3000'));
  for (const entry of COLLECTIONS) {
    const collectionId = seedId('collection', entry.slug);
    let heroMediaId: string | null = null;
    const hero = prepared.find((p) => p.painting.slug === entry.heroSlug);
    if (hero !== undefined) {
      heroMediaId = seedId('media', `catalogue:collection:${entry.slug}:HERO`);
      await tx
        .insert(media)
        .values({
          id: heroMediaId,
          cloudinaryPublicId: publicIdFor(hero.painting.slug, 'hero'),
          ownerType: 'COLLECTION',
          ownerId: collectionId,
          role: 'HERO',
          altText: hero.painting.heroAlt,
          width: hero.hero.w,
          height: hero.hero.h,
          dominantHex: hero.painting.dominantHex,
          zoomAssetPublicId: `${publicIdFor(hero.painting.slug, 'hero')}-zoom`,
          position: 0,
          isVideo: false,
          videoDurationSec: null,
        })
        .onConflictDoUpdate({
          target: media.id,
          set: {
            cloudinaryPublicId: sql`excluded."cloudinaryPublicId"`,
            altText: sql`excluded."altText"`,
            width: sql`excluded."width"`,
            height: sql`excluded."height"`,
            dominantHex: sql`excluded."dominantHex"`,
            zoomAssetPublicId: sql`excluded."zoomAssetPublicId"`,
          },
        });
    }

    const updated = await tx
      .update(collection)
      .set(heroMediaId === null ? { isFeatured: entry.isFeatured } : { isFeatured: entry.isFeatured, heroMediaId })
      .where(eq(collection.slug, entry.slug))
      .returning({ id: collection.id });
    const id = updated[0]?.id;
    if (id === undefined) continue;

    await tx.delete(collectionMember).where(eq(collectionMember.collectionId, id));
    if (entry.members.length > 0) {
      await tx.insert(collectionMember).values(
        entry.members.map((slug, position) => ({
          collectionId: id,
          productId: seedProductId(slug),
          position,
        })),
      );
    }
  }
}

try {
  console.log(`catalogue: reading photographs from ${SOURCE_DIR}`);
  const prepared: Prepared[] = [];
  for (const painting of CATALOGUE_PAINTINGS) prepared.push(await preparePhotos(painting));
  console.log(`catalogue: ${String(prepared.length)} paintings prepared in ${MEDIA_ROOT}`);

  const paintingIds = CATALOGUE_PAINTINGS.map((painting) => seedProductId(painting.slug));
  const demoIds = SEED_PRODUCTS.map((fixture) => seedProductId(fixture.slug));

  await dbUnpooled.transaction(async (tx) => {
    await applyStudioProfile(tx);
    await upsertContemporaryCategory(tx);
    await seedProducts(tx, CATALOGUE_PAINTINGS);
    // Painted in the studio in the USA (the seed writer stamps every product 'IN').
    await tx.update(product).set({ countryOfOrigin: 'US' }).where(inArray(product.id, paintingIds));
    await upsertPiecesAndCoas(tx);
    // A re-priced painting must not keep its old band: clear price-band tags, then re-derive.
    await tx.delete(productTag).where(
      and(
        inArray(productTag.productId, paintingIds),
        inArray(
          productTag.tagId,
          tx.select({ id: tag.id }).from(tag).where(eq(tag.type, 'price-band')),
        ),
      ),
    );
    await seedProductTags(tx, CATALOGUE_PAINTINGS);
    await upsertUsdPriceBands(tx);
    await upsertMedia(tx, prepared);
    await upsertCollections(tx, prepared);
    const archived = await tx
      .update(product)
      .set({ status: 'ARCHIVED' })
      .where(and(inArray(product.id, demoIds), eq(product.status, 'PUBLISHED')))
      .returning({ id: product.id });
    console.log(`catalogue: archived ${String(archived.length)} demo products`);
    await seedFeaturedScores(tx, paintingIds);
    await seedEmbeddings(tx, paintingIds);
  });
  console.log('catalogue: complete.');
} catch (error) {
  console.error('catalogue: FAILED —', error);
  process.exitCode = 1;
} finally {
  await pools.poolUnpooled.end();
  await pools.pool.end();
}
