import { sanityContentPort } from '@repo/adapter-sanity/content-port';
import type { Collection, ProductCardView } from '@repo/core';
import { clampIntroWords } from '@repo/core';
import { collectionsRepository } from '@repo/db/repositories/collections';
import { Container, ProductCard, ProductGrid } from '@repo/ui';

import { env } from '../../../../env';
import { cardHoverSrc, cardMedia } from '../../../../lib/card-media';
import { reportHomeModuleFailure } from '../../../../lib/observability';

/**
 * The FEATURED_COLLECTION module (phase 13b §2.2). 13a's `getFeaturedCollection()` (which
 * returns EXACTLY ONE Collection, deterministically, even when several are featured — §5), its
 * first 4 members by curated position (sold last, via the repository), and the Sanity intro
 * through `getCollectionEditorial(collectionId)` — keyed by our uuid, never a slug (DM-10). The
 * intro is defensively clamped to ≤ 60 words. CTA `View the collection` → `/collections/{slug}`.
 *
 * No featured Collection ⇒ the module is omitted entirely (AC 5). A Sanity outage silently drops
 * the intro (the port degrades, never throws); a Postgres failure omits the whole module and `/`
 * still returns 200 (§2.3).
 */
const FEATURED_MEMBER_LIMIT = 4;
const CURRENCY = env.NEXT_PUBLIC_DEFAULT_CURRENCY;

export async function FeaturedCollectionModule() {
  let collection: Collection | null = null;
  let members: readonly ProductCardView[] = [];
  try {
    collection = await collectionsRepository.getFeaturedCollection();
    if (collection === null) return null;
    members = await collectionsRepository.listCollectionMembers(collection.id, {
      sort: 'curated',
      currency: CURRENCY,
    });
  } catch (error) {
    reportHomeModuleFailure('FEATURED_COLLECTION', error);
    return null;
  }

  // Words from Sanity, through the port + last-good cache — degraded ⇒ the intro is silently
  // omitted and commerce is untouched (FR-CMS-006). The intro never comes from Postgres.
  let intro: string | null = null;
  const editorial = await sanityContentPort.getCollectionEditorial(collection.id);
  if (editorial.data !== null && editorial.data.intro !== null) {
    const clamped = clampIntroWords(editorial.data.intro);
    intro = clamped.text === '' ? null : clamped.text;
  }

  const cards = members.slice(0, FEATURED_MEMBER_LIMIT);

  return (
    <section
      className="ui-home-module ui-home-section"
      data-reveal=""
      aria-labelledby="home-featured-heading"
    >
      <Container width="content" className="flex flex-col gap-8">
        <div className="ui-home-section__head">
          <div className="flex flex-col gap-3">
            <h2 id="home-featured-heading" className="font-display text-heading-l text-ink-primary">
              {collection.title}
            </h2>
            {intro !== null && (
              <p className="max-w-prose text-body-l text-ink-secondary">{intro}</p>
            )}
          </div>
          <a
            className="ui-link ui-link--standalone text-label"
            href={`/collections/${collection.slug}`}
          >
            View the collection
          </a>
        </div>
        {cards.length > 0 && (
          <ProductGrid variant="paintings">
            {cards.map((view, index) => (
              <li key={view.id}>
                <ProductCard
                  view={view}
                  primary={cardMedia(view.primaryImage)}
                  hoverSrc={cardHoverSrc(view.hoverImage)}
                  index={index}
                />
              </li>
            ))}
          </ProductGrid>
        )}
      </Container>
    </section>
  );
}
