import { collectionsRepository } from '@repo/db/repositories/collections';

import { env } from '../../../../env';
import { cardMedia } from '../../../../lib/card-media';
import { reportHomeModuleFailure } from '../../../../lib/observability';
import { TopPicksSlideshow, type TopPick } from './top-picks-client';

/** The collection the slideshow draws from, in its curated order. */
const TOP_PICKS_COLLECTION = 'one-of-one';
const MAX_SLIDES = 8;

/**
 * "Top picks" — a slow, quiet slideshow of the studio's chosen paintings, under the hero.
 * Server half: reads the curated collection and builds each slide's image URLs (the client half
 * never builds a vendor URL). Any failure omits the module; the rest of Home renders.
 */
export async function TopPicksModule() {
  let picks: TopPick[] = [];
  try {
    const detail = await collectionsRepository.getCollectionBySlug(TOP_PICKS_COLLECTION);
    if (detail === null) return null;
    const members = await collectionsRepository.listCollectionMembers(detail.collection.id, {
      sort: 'curated',
      currency: env.NEXT_PUBLIC_DEFAULT_CURRENCY,
    });
    picks = members
      .filter((view) => !view.isSold)
      .slice(0, MAX_SLIDES)
      .flatMap((view) => {
        const media = cardMedia(view.primaryImage);
        if (media === null) return [];
        return [
          {
            id: view.id,
            href: `/products/${view.slug}`,
            title: view.title,
            subtitle: view.subtitle,
            price: view.price,
            image: {
              src: media.src,
              srcSet: media.srcSet,
              alt: media.alt,
              width: media.width,
              height: media.height,
            },
          },
        ];
      });
  } catch (error) {
    reportHomeModuleFailure('TOP_PICKS', error);
    return null;
  }
  if (picks.length < 2) return null;
  return <TopPicksSlideshow picks={picks} />;
}
