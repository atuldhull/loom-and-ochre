import type { HomeModuleView, ProductCardView } from '@repo/core';
import {
  collectionNewestBy,
  collectionDefaultSort,
  NEW_ARRIVALS_COLLECTION_SLUG,
} from '@repo/core';
import { collectionsRepository } from '@repo/db/repositories/collections';
import { Container, ProductCard, ProductGrid } from '@repo/ui';

import { env } from '../../../../env';
import { cardHoverSrc, cardMedia } from '../../../../lib/card-media';
import { reportHomeModuleFailure } from '../../../../lib/observability';

/**
 * The NEW_ARRIVALS module (phase 13b §2.2). A GRID (4-up desktop / 2-up mobile) of the first 8
 * members of the `new-arrivals` Collection IN ITS DEFAULT SORT (`publishedAt` DESC) — read
 * through 13a's `listCollectionMembers`, NOT a free-hand `ORDER BY`, so the module and its
 * `See everything new` link (`/collections/new-arrivals`) show exactly the same set in the same
 * order (AC 7). The Collection rule already excludes sold work, so "sold last" is a no-op here —
 * the `isSold ASC` pre-sort still rides along inside the repository (canon §5.2).
 *
 * Fewer than 2 members ⇒ the module is omitted (AC 5). A Postgres failure omits the module and
 * `/` still returns 200 (§2.3).
 */
const NEW_ARRIVALS_LIMIT = 8;
const CURRENCY = env.NEXT_PUBLIC_DEFAULT_CURRENCY;

export async function NewArrivalsModule({ module }: { readonly module: HomeModuleView }) {
  let members: readonly ProductCardView[] = [];
  try {
    const detail = await collectionsRepository.getCollectionBySlug(NEW_ARRIVALS_COLLECTION_SLUG);
    if (detail === null) return null;
    members = await collectionsRepository.listCollectionMembers(detail.collection.id, {
      sort: collectionDefaultSort(NEW_ARRIVALS_COLLECTION_SLUG),
      currency: CURRENCY,
      newestBy: collectionNewestBy(NEW_ARRIVALS_COLLECTION_SLUG),
    });
  } catch (error) {
    reportHomeModuleFailure('NEW_ARRIVALS', error);
    return null;
  }

  const cards = members.slice(0, NEW_ARRIVALS_LIMIT);
  if (cards.length < 2) return null;

  return (
    <section
      className="ui-home-module ui-home-section"
      data-reveal=""
      aria-labelledby="home-new-arrivals-heading"
    >
      <Container width="content" className="flex flex-col gap-8">
        <div className="ui-home-section__head">
          <h2
            id="home-new-arrivals-heading"
            className="font-display text-heading-l text-ink-primary"
          >
            {module.headline ?? 'New arrivals'}
          </h2>
          <a className="ui-link ui-link--standalone text-label" href="/collections/new-arrivals">
            See everything new
          </a>
        </div>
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
      </Container>
    </section>
  );
}
