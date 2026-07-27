import type { CategoryTileMedia, HomeModuleView, Media } from '@repo/core';
import { homeRepository } from '@repo/db/repositories/home';
import { CATEGORY_TREE, categoryHref, cn, Container, ImageFrame } from '@repo/ui';

import { reportHomeModuleFailure } from '../../../../lib/observability';
import { homeImageSlice } from '../../../../lib/home/media';

/**
 * The CATEGORY_TILES module (phase 13c §2.3; PRD §5.1.1). One tile per L1 Category, each a REAL
 * photo of a real piece (never an icon), the WHOLE tile a single link → `/shop/{slug}`.
 *
 * The taxonomy is `ui/shell`'s frozen `CATEGORY_TREE` (AMENDMENT-02, LOCKED) — imported, never
 * retyped, never a sixth Category invented. The phase file predates AMENDMENT-02 and says "five
 * L1 Categories"; the amendment (which this phase's own banner says wins) made the launch
 * catalogue three traditions, so this renders exactly the tree's L1s — three today. The imagery
 * (DM-10: bytes from Postgres) comes from `listCategoryTileMedia`, joined to the tree by slug.
 *
 * Mobile (§5.1.1 mobile deltas): 2-up, and when the count is odd the last tile spans full width
 * (with three traditions that is the third tile). A server component (§4). A Postgres failure
 * omits the whole module and `/` still returns 200 (§2.4).
 */
const TILE_IMAGE_SIZES = '(min-width: 1024px) 33vw, (min-width: 768px) 50vw, 100vw';

export async function CategoryTilesModule({ module }: { readonly module: HomeModuleView }) {
  let tileMedia: readonly CategoryTileMedia[] = [];
  try {
    tileMedia = await homeRepository.listCategoryTileMedia();
  } catch (error) {
    reportHomeModuleFailure('CATEGORY_TILES', error);
    return null;
  }

  const mediaBySlug = new Map<string, Media | null>(
    tileMedia.map((entry) => [entry.slug, entry.heroMedia] as const),
  );
  const oddCount = CATEGORY_TREE.length % 2 === 1;

  return (
    <section
      className="ui-home-module ui-home-section"
      data-reveal=""
      data-home-module="CATEGORY_TILES"
      aria-labelledby="home-tiles-heading"
    >
      <Container width="content" className="flex flex-col gap-8">
        <h2 id="home-tiles-heading" className="font-display text-heading-l text-ink-primary">
          {module.headline ?? 'The traditions'}
        </h2>
        <ul className="ui-home-tiles">
          {CATEGORY_TREE.map((l1, index) => {
            const media = mediaBySlug.get(l1.slug) ?? null;
            const image = media === null ? null : homeImageSlice(media, TILE_IMAGE_SIZES);
            const isLastWide = oddCount && index === CATEGORY_TREE.length - 1;
            return (
              <li
                key={l1.slug}
                className={cn('ui-home-tiles__tile', isLastWide && 'ui-home-tiles__tile--wide')}
              >
                <a className="ui-home-tiles__link focus-on-image" href={categoryHref(l1)}>
                  <ImageFrame
                    source={image}
                    seed={l1.slug}
                    frameClassName="ui-home-tiles__frame"
                    imageClassName="ui-home-tiles__image"
                    loading="lazy"
                    decoding="async"
                  />
                  <span className="ui-home-tiles__label text-heading-s text-ink-primary">
                    {l1.label}
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      </Container>
    </section>
  );
}
