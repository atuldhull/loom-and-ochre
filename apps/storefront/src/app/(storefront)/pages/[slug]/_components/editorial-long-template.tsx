import {
  createCloudinaryImageUrlBuilder,
  isCloudinaryConfigured,
} from '@repo/adapter-cloudinary/image-url';
import type { Page } from '@repo/core';
import {
  Breadcrumbs,
  Container,
  ImageFrame,
  PortableTextRenderer,
  type PortableTextResolvers,
} from '@repo/ui';

import { env } from '../../../../../env';
import { breadcrumbNode, crumbsFor, PageJsonLd } from './page-chrome';

/**
 * The `editorial-long` template — `/pages/about` (phase 12E §2.2; PRD §5.1.15).
 *
 * The `<h1>` is the page title — the phase-locked "One studio. One pair of hands." lives in
 * the CMS document, where Aarti can keep it true. The hero is the LCP: in the initial HTML,
 * `width`/`height` declared, `fetchpriority="high"`, NEVER lazy (§4 rule 3) — the exact
 * opposite posture of the body's lazy `imageBlock`s.
 */

// The declared hero frame — 3:2, matching 12D's editorial ratio; CLS contribution 0.
const HERO_WIDTH = 1280;
const HERO_HEIGHT = 853;

function EditorialHero({
  mediaId,
  altText,
}: {
  readonly mediaId: string;
  readonly altText: string;
}) {
  const builder = createCloudinaryImageUrlBuilder({ cloudName: env.CLOUDINARY_CLOUD_NAME });
  // Phase 15e §2.1.2: no DAM account ⇒ no `<img>` at all, and the ImageFrame motif is the hero.
  const source = isCloudinaryConfigured(env.CLOUDINARY_CLOUD_NAME)
    ? {
        src: builder.buildImageUrl({
          publicId: mediaId,
          // Paintings are the whole catalogue (AMENDMENT-02) — colour-critical delivery.
          colourCritical: true,
          preset: 'gallery-main',
          width: HERO_WIDTH,
          format: 'jpg',
        }),
        alt: altText,
        width: HERO_WIDTH,
        height: HERO_HEIGHT,
      }
    : null;
  return (
    <ImageFrame
      source={source}
      seed={mediaId}
      ratio={`${String(HERO_WIDTH)} / ${String(HERO_HEIGHT)}`}
      frameClassName="block w-full"
      // The LCP image: eager, high priority, in the initial HTML (§4 rule 3).
      fetchPriority="high"
      decoding="async"
    />
  );
}

export function EditorialLongTemplate({
  page,
  slug,
  resolvers,
}: {
  readonly page: Page;
  readonly slug: string;
  readonly resolvers: PortableTextResolvers;
}) {
  return (
    <Container width="prose" className="py-12 md:py-16">
      <PageJsonLd nodes={[breadcrumbNode(page, slug)]} />

      <div className="mb-8">
        <Breadcrumbs items={crumbsFor(page)} />
      </div>

      {page.heroMediaId !== null && (
        <div className="mb-8">
          <EditorialHero mediaId={page.heroMediaId} altText={page.heroAltText} />
        </div>
      )}

      {/* §2.2: exactly ONE <h1> — the verbatim CMS title. */}
      <h1 className="font-display text-display-l text-ink-primary">{page.title}</h1>
      {page.dek !== null && page.dek.trim() !== '' && (
        <p className="mt-4 text-body-l text-ink-secondary">{page.dek}</p>
      )}

      <div className="mt-8">
        <PortableTextRenderer blocks={page.bodyPortableText} resolvers={resolvers} />
      </div>
    </Container>
  );
}
