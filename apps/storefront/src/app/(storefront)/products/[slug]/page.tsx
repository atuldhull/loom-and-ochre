import {
  createCloudinaryImageUrlBuilder,
  isCloudinaryConfigured,
} from '@repo/adapter-cloudinary/image-url';
import {
  careSentencesFor,
  isColourCritical,
  isFrameVariant,
  isNotSuitableUnder3,
  parseDimensionsMm,
  resolveUnits,
  sanitizeStoryHtml,
  sortMediaForGallery,
  toySafetyFactsAreMissing,
  type DeliveryPromise,
  type Unit,
} from '@repo/core';
import { artisanRepository } from '@repo/db/repositories/artisan';
import { catalogRepository } from '@repo/db/repositories/catalog';
import { pdpRepository } from '@repo/db/repositories/pdp-repo';
import { settingsRepository } from '@repo/db/repositories/settings';
import {
  BuyBox,
  buildBuyBoxModel,
  CareModule,
  CoaPromise,
  ColourTruthModule,
  Container,
  DimensionsModule,
  MakerModule,
  PdpSelectionProvider,
  PdpVariantPane,
  ProvenanceModule,
  ReturnsModule,
  SimilarPiecesRail,
  StickyBuyBar,
  stickyBarVariantsOf,
  StoryModule,
  VariantDimensions,
  Breadcrumbs,
  type Crumb,
} from '@repo/ui';
import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { z } from 'zod';

import { env } from '../../../../env';
import { PRIMARY_MARKET } from '../../../../lib/market';
import { cardHoverSrc, cardMedia } from '../../../../lib/card-media';
import { buildRouteMetadata } from '../../_seo/metadata';
import type { GalleryProductContext } from '../../../../lib/gallery-view';
import { reportToySafetyFactsMissing } from '../../../../lib/observability';
import { buildPdpJsonLdScript } from '../../../../lib/pdp-jsonld';
import { loadSimilarRail } from '../../../../lib/similar-rail';
import {
  buildMaterialsRows,
  buildProvenanceBlocks,
  buildProvenanceLine,
  careRitualOf,
  careSlugsOf,
  colourFamilyLabelsOf,
  type TrustFacts,
} from '../../../../lib/trust-modules';
import { getCategoryTree } from '../../shop/_lib/categories';
import { Gallery } from './_components/gallery/gallery';

/**
 * `/products/{slug}` — the PDP route (phase 08b §2.1 + the 9b buy box; FR-PDP-001: flat,
 * category-free, immutable slug). Renders: breadcrumb · gallery · the buy box (title,
 * subtitle, price, availability, delivery line, CTA — PRD §7.1 zone 2) · the colour-fidelity
 * note · the COA promise. The body modules are phase 10's — their grid area stays empty.
 *
 * Phase 8's title/subtitle/edition markup MOVED into the buy box (`ui/pdp/buy-box.tsx`) —
 * still exactly one `<h1>`, same DOM order (§15.8); nothing is rendered twice.
 *
 * DOM order is the mobile order (§15.8); the desktop two-column layout is CSS grid placement
 * only (`.ui-pdp` in ui/styles.css), so tab order and screen-reader order are identical on
 * every device.
 *
 * 404 rule (§2.1): `status !== 'PUBLISHED'` or soft-deleted or nonexistent are all the same
 * `notFound()` — never a 403, never a "this is a draft" hint; the three responses are
 * indistinguishable (AC 9). The check happens BLOCKING, before any Suspense boundary, and
 * again in `generateMetadata` — the 07c posture: only a blocking notFound() can set a real
 * 404 status.
 */

/**
 * THE per-request mechanism (phase 9b §2.1, named): `export const dynamic = 'force-dynamic'`
 * — the whole route renders on every request, no ISR, no data cache. 8b set it for the
 * live-read media (FLOW-04.1 / AC 10); the buy box RAISES the stakes: a `Sold` Piece
 * rendering its old one-of-one badge from a static cache is exactly the failure §7-local
 * FR-PDP-007 forbids. PPR was considered and deliberately not adopted: the availability-bearing region
 * is most of the page, and a partially-prerendered shell buys nothing here yet.
 */
export const dynamic = 'force-dynamic';

type Params = Promise<{ slug: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Zod at the route boundary (07c posture): a non-slug-shaped param is 404 before any query. */
const ProductSlugSchema = z
  .string()
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

/**
 * §7.6.2 destination resolution, in its order, as far as the data exists this phase:
 *  1. The Customer's default Address — customer auth does not exist yet (phase 16+).
 *  2. The "Check delivery" pincode — the control is INERT this phase (phase 21 wires it),
 *     so no first-party cookie is ever written to read.
 *  3. Geo-IP country — the platform's `x-vercel-ip-country` request header, when present.
 *  4. Nothing known → **'IN'**, the launch market: this phase is INR-only (D1 India-first,
 *     no non-INR presentment until phase 26), so the domestic transit range is what rows
 *     1–3 would resolve for effectively all launch traffic. §7.6.2 row 4's ships-by-only
 *     posture returns the moment a non-IN visitor is actually distinguishable — an unknown
 *     COUNTRY (a geo header outside the transit table) still degrades honestly to
 *     SHIP_DATE_ONLY. Flagged in the 9b report for phases 21/26 to revisit.
 */
async function resolveDestinationCountry(): Promise<string> {
  const requestHeaders = await headers();
  const geo = requestHeaders.get('x-vercel-ip-country')?.trim() ?? '';
  return geo === '' ? PRIMARY_MARKET : geo.toUpperCase();
}

/**
 * Phase 10B §2.2 — the unit default, in its exact order and no other: (1) a valid `units`
 * cookie; else (2) `in` when the edge geo country header is US or GB; else (3) `cm`.
 * The PDP is already per-request (`force-dynamic`, phase 9's mode — NOT changed for this
 * cookie), so the cookie is read server-side and `data-units` rides the initial HTML: the
 * first paint is already in the visitor's unit, zero CLS, correct with JS disabled.
 */
async function resolveUnitsPreference(): Promise<Unit> {
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
  return resolveUnits(
    cookieStore.get('units')?.value ?? null,
    requestHeaders.get('x-vercel-ip-country'),
    // A US-facing (USD) storefront defaults unknown visitors to inches.
    env.NEXT_PUBLIC_DEFAULT_CURRENCY === 'USD' ? 'in' : 'cm',
  );
}

/**
 * One load per request (`cache()` spans page + generateMetadata, never cross-request — a
 * stale product is a fabricated product).
 */
const loadProductPage = cache(async (rawSlug: string) => {
  const slug = ProductSlugSchema.safeParse(rawSlug);
  if (!slug.success) return null;

  // The repository already filters `deletedAt IS NULL` on every read (DM-04) — a
  // soft-deleted Product comes back null and lands in the same notFound() as a DRAFT.
  const product = await catalogRepository.getProductBySlug(slug.data);
  if (product === null || product.status !== 'PUBLISHED') return null;

  const defaultVariant =
    product.variants.find((variant) => variant.isDefault) ?? product.variants[0] ?? null;

  const [productMedia, piece] = await Promise.all([
    catalogRepository.getMediaForOwner('PRODUCT', product.id),
    defaultVariant === null
      ? Promise.resolve(null)
      : catalogRepository.getPieceByVariantId(defaultVariant.id),
  ]);

  // Canon §8.2 #4: a Piece has "own photos" — merged into the one gallery list (§1.3).
  const pieceMedia =
    piece === null ? [] : await catalogRepository.getMediaForOwner('PIECE', piece.id);

  // Phase 10a: the Piece itself rides along — its `uniqueNotes` is §12.1.1's "what makes
  // it itself" source for a one-of-one. Same read, no extra query.
  return { product, productMedia, pieceMedia, piece };
});

/**
 * THE availability read (phase 9a's `getPdpView` — §7-local FR-PDP-007 / AC-PDP-02): ONE
 * server round trip drives badge, sub-line, CTA, delivery line, quantity ceilings and
 * `schemaAvailability`, so the five surfaces can never disagree. `today` is the current
 * instant, read HERE at the route and injected — `core/` converts it to the Asia/Kolkata
 * civil date and never touches a clock (identical dates under any server TZ, AC 5).
 * FR-PDP-014 lives in the repository: `?variant=` wins → cheapest available → nothing;
 * an unknown value falls back, never 404s, never throws. `CURRENCY_UNPRICED` and
 * `MTO_HORIZON_EXHAUSTED` are data-integrity states and throw to the error boundary —
 * loud beats a fabricated price or date (the 07b posture).
 */
const loadPdpView = cache(async (rawSlug: string, variantSlug: string | undefined) => {
  const slug = ProductSlugSchema.safeParse(rawSlug);
  if (!slug.success) return null;
  const destinationCountry = await resolveDestinationCountry();
  return pdpRepository.getPdpView(slug.data, variantSlug, new Date(), destinationCountry);
});

/**
 * The 9c model's one edge the single read cannot cover: when `?variant=` preselects an
 * OUT-OF-STOCK variant, the view's own promise is `NONE` — but the client-side switch to an
 * in-stock sibling must still show that sibling's dates FROM THE ALREADY-LOADED PAYLOAD (no
 * client fetch, §1.1.2). The promise's inputs are product-level (only `isPurchasable`
 * varies by variant), so ONE extra server read against a purchasable sibling resolves it.
 * On the common path (selected variant purchasable) this costs nothing. Flagged in the 9c
 * report — a later phase may put the closures/buffer/transit inputs on `PdpView` instead.
 */
async function resolveFallbackDeliveryPromise(
  slug: string,
  view: NonNullable<Awaited<ReturnType<typeof loadPdpView>>>,
): Promise<DeliveryPromise | null> {
  if (view.availability.isPurchasable) return null; // the view's own promise covers it
  if (view.product.availabilityType === 'SOLD_ARCHIVED') return null; // no promise, ever
  const sibling = view.variants.find((variant) => variant.available > 0 && !variant.isSelected);
  if (sibling === undefined) return null; // nothing purchasable — NONE is the truth
  const destinationCountry = await resolveDestinationCountry();
  const siblingView = await pdpRepository.getPdpView(
    slug,
    sibling.variantSlug,
    new Date(),
    destinationCountry,
  );
  return siblingView?.deliveryPromise ?? null;
}

function variantParamOf(searchParams: Record<string, string | string[] | undefined>) {
  const raw = searchParams['variant'];
  // Only a plain string is a candidate; anything else falls into FR-PDP-014's fallback.
  return typeof raw === 'string' && raw !== '' ? raw : undefined;
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { slug } = await params;
  const data = await loadProductPage(slug);
  // 404 decided HERE, before the first byte (the 07c blocking-404 shape).
  if (data === null) notFound();
  const { product } = data;
  // SEO-016 / AC-PDP-04 / CN-5 / CN-6 / SD-1: the PDP is self-canonical and indexable, and a
  // SOLD_ARCHIVED PDP is BYTE-IDENTICAL to a live one (canon §5.1: it is a commission landing
  // page; §11.7.2 SEO-601). `?variant=` never enters the canonical (§7.7.2). `soldArchived` is
  // passed so the matrix test can pin the sold row — the classifier returns the same answer.
  return buildRouteMetadata(
    `/products/${product.slug}`,
    undefined,
    {
      // 34g / NN-07: the shop name is a `Setting`, read live here (never the deleted env var).
      title: `${product.seoTitle ?? product.title} · ${await settingsRepository.brandName()}`,
      description: product.seoDescription ?? product.subtitle ?? undefined,
    },
    { soldArchived: product.availabilityType === 'SOLD_ARCHIVED' },
  );
}

export default async function ProductPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const { slug } = await params;
  const query = await searchParams;
  const [data, view, artisanCard, units, whatsappNumber] = await Promise.all([
    loadProductPage(slug),
    loadPdpView(slug, variantParamOf(query)),
    // Phase 10a §2.2 — the maker card's one sanctioned read (Setting-backed until phase 12
    // re-points it at Sanity). Null ⇒ the module does not render; nothing else changes.
    artisanRepository.getArtisanCard(),
    // Phase 10B §2.2 — cookie > US/GB geo header > cm.
    resolveUnitsPreference(),
    // Phase 14g / D1 — the enquiry CTA's optional `wa.me` link. A missing Setting (or a read
    // that throws) simply omits the WhatsApp link; the contact-page link still reaches a human.
    settingsRepository
      .getContactSettings()
      .then((settings) => settings.whatsappNumber)
      .catch(() => null),
  ]);
  if (data === null || view === null) notFound();
  const { product, productMedia, pieceMedia, piece } = data;
  const sold = view.product.availabilityType === 'SOLD_ARCHIVED';

  // The 9c buy-box model: EVERY variant's buy-box state pre-resolved on the server from the
  // one read, so the client swaps snapshots — it never derives, never fetches (§1.1.2).
  const [fallbackDeliveryPromise, similarCards] = await Promise.all([
    resolveFallbackDeliveryPromise(slug, view),
    // Phase 10C: the similar-pieces read — server-computed, tag-cached with a bounded
    // revalidate (lib/similar-rail.ts), NEVER a client fetch (PERF-003). Exactly three
    // qualifying candidates or the module is not rendered at all (FR-PDP-016).
    loadSimilarRail(view.product.id),
  ]);
  const buyBoxModel = buildBuyBoxModel(view, fallbackDeliveryPromise);

  // §7.30: the trail comes from the Product's one leaf Category and its parent — never the
  // referring page, never a Collection, never the (flat) URL.
  const tree = await getCategoryTree();
  const l1 = tree.find((node) => node.id === product.category.parentId) ?? null;
  const crumbs: readonly Crumb[] = [
    { label: 'Shop', href: '/shop' },
    ...(l1 === null
      ? []
      : [
          { label: l1.title, href: `/shop/${l1.slug}` },
          { label: product.category.title, href: `/shop/${l1.slug}/${product.category.slug}` },
        ]),
    { label: product.title, href: null },
  ];

  const galleryProduct: GalleryProductContext = {
    title: product.title,
    leafCategorySlug: product.category.slug,
    tags: product.tags.map((tag) => `${tag.type}:${tag.slug}`),
  };

  // Phase 10B: the diagram's Category overrides (§7.13.1) check both the leaf and its L1.
  const categorySlugs = [l1?.slug, product.category.slug].filter(
    (value): value is string => typeof value === 'string',
  );
  // The pane shown when nothing is selected (a SOLD PDP still shows its dimensions —
  // honest provenance): the default variant, else the first.
  const fallbackVariantSlug =
    view.selectedVariant?.variantSlug ??
    view.variants.find((variant) => variant.isDefault)?.variantSlug ??
    view.variants[0]?.variantSlug ??
    null;

  // ── Phase 10a: the trust modules — view models from the SAME reads (§2.6, SEO-015) ────
  const imageBuilder = createCloudinaryImageUrlBuilder({ cloudName: env.CLOUDINARY_CLOUD_NAME });
  // 15e §2.1.2: with no DAM account, every derivative URL below is known to 404 — so the media
  // slices are `null` and the ImageFrame motif holds each box. The JSON-LD keeps its URLs: a
  // structured-data image reference is not a rendered `<img>` and SEO-015 owns that surface.
  const mediaDeliverable = isCloudinaryConfigured(env.CLOUDINARY_CLOUD_NAME);

  // ── Phase 10D: the ONE JSON-LD `@graph` (SD-A / SD-C) — server-rendered into the initial
  // HTML from the SAME reads as the buy box (SEO-015: `view` drives price, currency and
  // availability; a second query could disagree). Zero client JS; phase 49's CSP adds the
  // nonce to this tag when it exists — nothing to do here until then.
  const jsonLdScript = buildPdpJsonLdScript({
    view,
    product,
    media: [...productMedia, ...pieceMedia],
    l1Title: l1?.title ?? null,
    crumbs,
    imageBuilder,
    siteUrl: env.NEXT_PUBLIC_SITE_URL,
    brandName: await settingsRepository.brandName(),
    today: new Date(),
  });

  // The safety gate FIRST (§2.1): the ONE derivation (phase 35b §2.2 — `isNotSuitableUnder3`),
  // replacing 35a's temporary `requiresUnderThreeWarning` read here. It is DERIVED from the two
  // ProductToySafety facts and renders with no Tag set; the `care:not-suitable-under-3` Tag is
  // ONE fail-safe input (it can only ADD a warning, never remove one) so a warranted warning can
  // never be merchandised away — DIRECTION: `ageSuitabilityMonths >= 36` means not-under-3.
  // (Flagged for the Lead PM: canon §4.5 TSG-03 reads the warning as facts-only; 35b's brief and
  //  PRD §6.10.2 make the Tag a fail-safe input, which preserves TSG-03's intent.)
  const safetyFacts = {
    ageSuitabilityMonths: product.ageSuitabilityMonths,
    hasLoosePartsDeclaration: product.hasLoosePartsDeclaration,
  };
  const showUnderThreeWarning = isNotSuitableUnder3(
    {
      ageSuitabilityMonths: product.ageSuitabilityMonths,
      hasLoosePartsDeclaration: product.hasLoosePartsDeclaration === true,
    },
    galleryProduct.tags,
  );
  if (l1?.slug === 'toys' && toySafetyFactsAreMissing(safetyFacts)) {
    // TSG-02 (the publish gate) is phase 35's: a toys-leaf Product with both facts null is
    // a data error — no warning renders (no facts justify one), and the event is reported
    // (§2.1). Dormant at launch: `toys` is a retired reserved slug (AMENDMENT-02).
    reportToySafetyFactsMissing(product.id);
  }

  const trustFacts: TrustFacts = {
    tags: product.tags,
    provenanceItemsJson: product.provenanceItemsJson,
    hoursToMake: product.hoursToMake,
    categorySlug: product.category.slug,
    countryOfOrigin: product.countryOfOrigin,
    ageSuitabilityMonths: product.ageSuitabilityMonths,
    hasLoosePartsDeclaration: product.hasLoosePartsDeclaration,
    pieceUniqueNotes: piece?.uniqueNotes ?? null,
    studioTown: artisanCard?.town ?? null,
  };

  // §7.11: sanitised server-side before render; blank ⇒ the whole block is absent.
  const storyHtml = sanitizeStoryHtml(product.storyHtml);
  // §7.14: the closed care map — a lookup miss throws in dev/test, renders nothing live.
  const careSentences = careSentencesFor(careSlugsOf(product.tags), {
    strict: env.NODE_ENV !== 'production',
  });
  const careRitual = careRitualOf(product.provenanceItemsJson);
  // §2.3: the swatch reads the HERO Media's `dominantHex` — data, not a styled colour.
  const heroDominantHex = productMedia.find((media) => media.role === 'HERO')?.dominantHex ?? null;

  // §12.1.2: the maker's-mark shot, through the media port. `Media.caption` does not exist
  // (canon §8.2 #9 — the phantom held again); the shot carries its alt text, no caption.
  const makersMarkMedia =
    productMedia.find((media) => media.role === 'MAKERS_MARK' && !media.isVideo) ?? null;
  const makersMark =
    makersMarkMedia === null
      ? null
      : {
          // 15e: an undeliverable derivative is an EMPTY src, never a URL that 404s — the row
          // still owns its box and ImageFrame fills it with the designed motif.
          src: !mediaDeliverable
            ? ''
            : imageBuilder.buildImageUrl({
                publicId: makersMarkMedia.cloudinaryPublicId,
                colourCritical: isColourCritical(makersMarkMedia, {
                  leafCategorySlug: product.category.slug,
                  tags: galleryProduct.tags,
                }),
                preset: 'gallery-main',
                width: 640,
                format: 'jpg',
              }),
          alt: makersMarkMedia.altText,
          width: makersMarkMedia.width,
          height: makersMarkMedia.height,
        };

  // §7.15: the portrait at 96×96 (a DPR-2 candidate rides an x-descriptor srcSet).
  const maker =
    artisanCard === null
      ? null
      : {
          name: artisanCard.name,
          town: artisanCard.town,
          yearsPractising: artisanCard.yearsPractising,
          oneLine: artisanCard.oneLine,
          portrait: {
            // 15e: empty rather than a URL known to 404 — the 96 px square keeps its motif.
            src: !mediaDeliverable
              ? ''
              : imageBuilder.buildImageUrl({
                  publicId: artisanCard.portrait.cloudinaryPublicId,
                  colourCritical: false,
                  preset: 'thumb',
                  width: 96,
                  format: 'jpg',
                }),
            srcSet: !mediaDeliverable
              ? undefined
              : [96, 192]
                  .map(
                    (width, index) =>
                      `${imageBuilder.buildImageUrl({
                        publicId: artisanCard.portrait.cloudinaryPublicId,
                        colourCritical: false,
                        preset: 'thumb',
                        width,
                        format: 'jpg',
                      })} ${String(index + 1)}x`,
                  )
                  .join(', '),
            alt: artisanCard.portrait.altText,
          },
        };

  // §7.20 / FR-PDP-019 (DM-08): the COA promise renders for ONE_OF_A_KIND — and stays on a
  // SOLD_ARCHIVED PDP that carries a Piece (§11.7.1: the sold state removes nothing except
  // add-to-cart). Never for LIMITED_STOCK / MADE_TO_ORDER / PRE_ORDER: COAs exist only for
  // Pieces.
  const showCoaPromise =
    view.pieceCode !== null &&
    (view.product.availabilityType === 'ONE_OF_A_KIND' ||
      view.product.availabilityType === 'SOLD_ARCHIVED');

  // §7.29 / §15.9: the sticky bar's 40×50 hero thumbnail — built through the media PORT
  // (the vendor's name stays in adapters/), from the same role-ordered list the gallery
  // leads with, carrying the hero's REAL alt text (rule 5). A video hero (none seeded) has
  // no thumb-preset derivative — the bar simply renders without a thumbnail.
  const heroMedia = sortMediaForGallery([...productMedia, ...pieceMedia])[0] ?? null;
  const barThumb =
    heroMedia === null || heroMedia.isVideo
      ? null
      : {
          // 15e: empty rather than a URL known to 404 — the 40 × 50 box keeps its motif.
          src: !mediaDeliverable
            ? ''
            : imageBuilder.buildImageUrl({
                publicId: heroMedia.cloudinaryPublicId,
                colourCritical: isColourCritical(heroMedia, {
                  leafCategorySlug: product.category.slug,
                  tags: product.tags.map((tag) => `${tag.type}:${tag.slug}`),
                }),
                preset: 'thumb',
                width: 96,
                format: 'jpg',
              }),
          alt: heroMedia.altText,
        };

  return (
    // The selection provider is the PDP's ONE client-side fact (the selected variantSlug) —
    // the buy box sets it, the sticky bar mirrors it, and phase 10's dimensions/weight
    // modules will read it the same way (the AC-PDP-18 seam).
    <PdpSelectionProvider initialVariantSlug={buyBoxModel.initialVariantSlug}>
      {/* Phase 10B §2.2 — the unit scope: `data-units` in the INITIAL HTML (the route is
          per-request, so the cookie is read server-side); the UnitToggle flips this one
          attribute and CSS shows the other pre-rendered unit strings in one paint.
          display: contents — the div owns no box, so layout is byte-identical to 10a. */}
      <div className="ui-units-scope" data-units={units}>
        {/* Phase 10D (SD-A / SD-C): ONE ld+json script per page, one @graph inside it —
          serialised with `<` escaped so no value can close the element early. */}
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript }} />
        {/* Tighter page rhythm below md — FR-PDP-001's fold budget on 360×640 is spent on the
          gallery and the buy information, not on chrome; desktop keeps the section rhythm. */}
        <Container width="content" className="ui-pdp py-4 md:py-8">
          <div className="ui-pdp__crumbs">
            <Breadcrumbs items={crumbs} condensed />
          </div>
          <div className="ui-pdp__gallery">
            <Gallery
              product={galleryProduct}
              productMedia={productMedia}
              pieceMedia={pieceMedia}
              sold={sold}
            />
          </div>
          <div className="ui-pdp__summary">
            {/* Zone 2 (§7.1): ONE server read (`view`) drives every availability surface. */}
            <BuyBox
              view={view}
              model={buyBoxModel}
              showUnderThreeWarning={showUnderThreeWarning}
              whatsappNumber={whatsappNumber}
            />
            {/* §7.15 / §12.2.2: directly under the buy box — desktop right column, mobile
              next below (the §7.10 trust strip does not exist yet). Any artisan Setting
              missing ⇒ the card is null and NOTHING renders (§2.2). */}
            {maker !== null && (
              <MakerModule
                name={maker.name}
                town={maker.town}
                yearsPractising={maker.yearsPractising}
                oneLine={maker.oneLine}
                portrait={maker.portrait}
              />
            )}
          </div>
          <div className="ui-pdp__colour-note">
            {/* §7.2.3's locked note, in its Paintings form: the PRD swaps sentence two for the
            north-daylight line, and AMENDMENT-02 retires the wool copy patterns (the dye-lot
            clause and the swatch-card link to a retired wool Category) — the launch catalogue
            is all paintings. Flagged in the 8b phase report. The buy box's ask CTA carries
            id="ask", the target of the fragment link below. */}
            <p className="m-0 text-body-s text-ink-secondary">
              <strong>On colour.</strong> Paint dries darker than it looks wet. This was
              photographed in north daylight, on a colour-managed screen, with no filter and no
              grading. If the colour has to be exact,{' '}
              <a className="ui-link ui-link--inline" href="#ask">
                ask me for a photo in daylight
              </a>{' '}
              before you buy.
            </p>
          </div>
          {/* The body column (§7.1 rows 4–13, phase 10a's slice): story → materials &
          provenance → colour truth → care → returns. Dimensions/weight are 10B's; making-of,
          packaging, shipping, reviews, Q&A and the rails are later phases'. Every module
          renders present-only — a missing value is a missing block, never a placeholder. */}
          <div className="ui-pdp__body">
            <StoryModule storyHtml={storyHtml} />
            <ProvenanceModule
              blocks={buildProvenanceBlocks(trustFacts)}
              makersMark={makersMark}
              line={buildProvenanceLine(trustFacts)}
              rows={buildMaterialsRows(trustFacts)}
            />
            {/* §7.1 rows 6–7 (phase 10B): dimensions, the cm/in toggle, the scale diagram and
              the weight line — per-VARIANT (§7.13.3's last row / FR-PDP-013), from the same
              one `getPdpView` read. Multi-variant Products render one server-built pane per
              variant, swapped by the 9c selection context (the AC-PDP-18 seam); a server
              round-trip via `?variant=` lands with the resolved variant's pane already
              visible in the initial HTML. A variant whose dimensionsMmJson fails the shape
              gate renders NO table and NO diagram — never a zero-size box (AC 7). */}
            <DimensionsModule initialUnits={units}>
              {view.variants.length === 1
                ? view.variants.map((variant) => (
                    <VariantDimensions
                      key={variant.id}
                      productTitle={product.title}
                      variantSlug={variant.variantSlug}
                      dims={parseDimensionsMm(variant.dimensionsMmJson)}
                      weightGrams={variant.weightGrams}
                      framed={isFrameVariant(variant.optionValuesJson)}
                      categorySlugs={categorySlugs}
                    />
                  ))
                : view.variants.map((variant) => (
                    <PdpVariantPane
                      key={variant.id}
                      variantSlug={variant.variantSlug}
                      isFallback={variant.variantSlug === fallbackVariantSlug}
                    >
                      <VariantDimensions
                        productTitle={product.title}
                        variantSlug={variant.variantSlug}
                        dims={parseDimensionsMm(variant.dimensionsMmJson)}
                        weightGrams={variant.weightGrams}
                        framed={isFrameVariant(variant.optionValuesJson)}
                        categorySlugs={categorySlugs}
                      />
                    </PdpVariantPane>
                  ))}
            </DimensionsModule>
            <ColourTruthModule
              swatchHex={heroDominantHex}
              colourFamilies={colourFamilyLabelsOf(product.tags)}
            />
            <CareModule sentences={careSentences} ritual={careRitual} />
            <ReturnsModule
              returnWindowDays={view.returnWindowDays}
              showFinalSaleException={product.isPersonalisable}
            />
          </div>
          {showCoaPromise && view.pieceCode !== null && (
            <div className="ui-pdp__coa">
              <CoaPromise pieceCode={view.pieceCode} edition={view.edition} />
            </div>
          )}
        </Container>
        {/* Phase 10C — §7.1 row 15: the similar rail closes the PDP. Its OWN container,
          deliberately OUTSIDE the `.ui-pdp` grid: the sticky summary column travels the
          grid's full height, so a full-width row inside the grid would sit under the buy
          box (proven visually — see .ui-similar-rail in ui/styles.css). Server-rendered in
          the initial HTML (heights reserved by the cards' 4:5 frames — CLS 0), exactly
          three available pieces or nothing (FR-PDP-016). On a sold PDP the heading flips
          to the §7.25 commission-funnel form; a sold Piece never appears AS a card. */}
        {similarCards.length === 3 && (
          <Container width="content" className="pb-4 md:pb-8">
            <SimilarPiecesRail
              sold={sold}
              cards={similarCards.map((card) => ({
                view: card,
                primary: cardMedia(card.primaryImage),
                hoverSrc: cardHoverSrc(card.hoverImage),
              }))}
            />
          </Container>
        )}
        {/* §7.29 / §15.9: LAST in the DOM, sticky at the end of the flow — it appears only
          once the primary CTA scrolls out above, mirrors the CTA's CURRENT state from the
          shared selection, and settles before the footer so it can never cover it. */}
        <StickyBuyBar
          thumb={barThumb}
          productSlug={view.product.slug}
          sold={sold}
          fallback={{
            cta: view.availability.cta,
            price: buyBoxModel.unselected.price,
            range: buyBoxModel.unselected.range,
          }}
          variants={stickyBarVariantsOf(buyBoxModel)}
        />
      </div>
    </PdpSelectionProvider>
  );
}
