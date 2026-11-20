import { createStaticTransitEstimator } from '@repo/adapter-static-transit/transit';
import {
  buildPdpJsonLd,
  isColourCritical,
  serializeJsonLd,
  sortMediaForGallery,
  type CatalogProduct,
  type ImageUrlBuilder,
  type Media,
  type PdpBreadcrumb,
  type PdpView,
} from '@repo/core';

import { PRIMARY_MARKET } from './market';
import { reportInvalidJsonLdPrice } from './observability';

/**
 * lib/pdp-jsonld — assembles phase 10D's `SeoSettings` from the reads the PDP route ALREADY
 * holds (SEO-015: the JSON-LD renders from the same request as the buy box — no second
 * query, no client JS) and serialises the one `@graph` (SD-A / SD-C). Everything here is
 * plumbing; the shape decisions live in `core/seo`.
 */

/** The visible trail as the page renders it (`Breadcrumbs`) — `href` null on the last crumb. */
export type JsonLdCrumb = {
  readonly label: string;
  readonly href: string | null;
};

// One static-table estimator per process — it holds no state beyond the frozen table.
const transitEstimator = createStaticTransitEstimator(PRIMARY_MARKET);

export function buildPdpJsonLdScript(args: {
  readonly view: PdpView;
  readonly product: CatalogProduct;
  /** Product + Piece media, unsorted — sorted here by the ONE role order, HERO first. */
  readonly media: readonly Media[];
  readonly l1Title: string | null;
  readonly crumbs: readonly JsonLdCrumb[];
  readonly imageBuilder: ImageUrlBuilder;
  readonly siteUrl: string;
  readonly brandName: string;
  readonly today: Date;
}): string {
  const { view, product } = args;
  const origin = new URL(args.siteUrl).origin;

  // Rule 11's belt-and-braces: a non-positive price cannot exist (DB CHECK + domain + UI),
  // but if one ever reaches render, core/seo omits that Offer and THIS line is the report
  // (the phase-49 Sentry seam) — the page still renders.
  for (const variant of view.variants) {
    if (variant.price.minor <= 0n) {
      reportInvalidJsonLdPrice(view.product.id, variant.sku);
    }
  }

  // §17.11.3: the Media role shots in `position` order, the HERO first, videos excluded —
  // the SAME `sortMediaForGallery` order the gallery leads with, as absolute delivery URLs.
  const tags = product.tags.map((tag) => `${tag.type}:${tag.slug}`);
  const images = sortMediaForGallery([...args.media])
    .filter((media) => !media.isVideo)
    .map((media) =>
      args.imageBuilder.buildImageUrl({
        publicId: media.cloudinaryPublicId,
        colourCritical: isColourCritical(media, {
          leafCategorySlug: product.category.slug,
          tags,
        }),
        preset: 'gallery-main',
        width: 1600,
        format: 'jpg',
      }),
    );

  const breadcrumbs: readonly PdpBreadcrumb[] = args.crumbs.map((crumb) => ({
    name: crumb.label,
    item: crumb.href === null ? null : `${origin}${crumb.href}`,
  }));

  const graph = buildPdpJsonLd(view, {
    brandName: args.brandName,
    siteUrl: args.siteUrl,
    today: args.today,
    images,
    descriptionHtml: product.descriptionHtml,
    categoryPath:
      args.l1Title === null
        ? product.category.title
        : `${args.l1Title} > ${product.category.title}`,
    materialLabels: product.tags.filter((tag) => tag.type === 'material').map((tag) => tag.label),
    colourFamilyLabels: product.tags
      .filter((tag) => tag.type === 'colour-family')
      .map((tag) => tag.label),
    countryOfOrigin: product.countryOfOrigin,
    publishedAt: product.publishedAt,
    safetyFacts: {
      ageSuitabilityMonths: product.ageSuitabilityMonths,
      hasLoosePartsDeclaration: product.hasLoosePartsDeclaration,
    },
    breadcrumbs,
    // §2.5: `shippingDestination` is IN — the launch market; the same static adapter the
    // delivery promise reads (phase 21 replaces the table behind the same port).
    transit: transitEstimator.estimateTransit(PRIMARY_MARKET),
    market: PRIMARY_MARKET,
  });

  return serializeJsonLd(graph);
}
