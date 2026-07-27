import type { HomeModuleView, Media } from '@repo/core';
import { homeRepository } from '@repo/db/repositories/home';
import { Container } from '@repo/ui';

import { reportHomeModuleFailure } from '../../../../lib/observability';
import { HomeHeroMedia } from '../_components/hero-media';

/**
 * The HERO module (phase 13b §2.2). ONE image — the page's LCP element and its only `<h1>`.
 * The headline and the short paragraph are editorial words from Sanity (`heading` / `body`);
 * the CTA labels are LOCKED copy, constants here, never editorial (Aarti cannot rename a button
 * — §2.1). Below `bp.md` the headline sits BELOW the image (never over it) and the art-directed
 * portrait derivative renders — both handled in `HomeHeroMedia` + the CSS.
 *
 * Video note (§2.2 / UX-002): the honest UNCONFIGURED media default serves a still, and the
 * poster still is the LCP element on every viewport; the optional DESKTOP muted-loop autoplay is
 * a progressive enhancement not built here (there is no video field in the phase-12A schema and
 * no asset to load — flagged in the report). No autoplay ever runs, which is exactly what the
 * reduced-motion / Save-Data / mobile rules require.
 *
 * A Postgres failure resolving the hero Media omits the module (§2.3) — `/` still returns 200.
 */
export async function HeroModule({ module }: { readonly module: HomeModuleView }) {
  let media: Media | null = null;
  let ctaHref = '/shop';
  let ctaLabel = 'Browse the shop';

  try {
    if (module.heroMediaId !== undefined) {
      const rows = await homeRepository.getMediaByIds([module.heroMediaId]);
      media = rows[0] ?? null;
    }
    if (module.productId !== undefined) {
      const slug = await homeRepository.getProductSlugById(module.productId);
      if (slug !== null) {
        ctaHref = `/products/${slug}`;
        ctaLabel = 'See the piece';
      }
    }
  } catch (error) {
    reportHomeModuleFailure('HERO', error);
    return null;
  }

  // Alt text: Sanity `heroAltText` when present (words), else the Postgres Media's own
  // human-written alt (NN-03) — the frame renders the sunken box + alt on an image failure.
  const heroMedia: Media | null =
    media === null
      ? null
      : module.heroAltText !== undefined
        ? { ...media, altText: module.heroAltText }
        : media;

  return (
    <section
      className="ui-home-module ui-home-hero"
      data-reveal=""
      aria-labelledby="home-hero-heading"
    >
      {heroMedia !== null && <HomeHeroMedia media={heroMedia} />}
      <Container width="content" className="ui-home-hero__words">
        {module.headline !== undefined && (
          <h1 id="home-hero-heading" className="font-display text-display-xl text-ink-primary">
            {module.headline}
          </h1>
        )}
        {module.body !== undefined && (
          <p className="max-w-prose text-body-l text-ink-secondary">{module.body}</p>
        )}
        <p className="ui-home-hero__actions">
          <a className="ui-button ui-button--primary ui-button--lg" href={ctaHref}>
            <span className="ui-button__label">{ctaLabel}</span>
          </a>
          {/* /studio is phase 14's — an inert link today, correct output of this sub-phase. */}
          <a className="ui-link ui-link--standalone text-label" href="/studio">
            Read the studio story
          </a>
        </p>
      </Container>
    </section>
  );
}
