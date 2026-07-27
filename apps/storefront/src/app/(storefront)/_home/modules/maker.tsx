import type { HomeModuleView, Media } from '@repo/core';
import { homeRepository } from '@repo/db/repositories/home';
import { Container, ImageFrame } from '@repo/ui';

import { reportHomeModuleFailure } from '../../../../lib/observability';
import { homeImageSlice } from '../../../../lib/home/media';

/**
 * The MAKER module (phase 13c §2.3; PRD §5.1.1). Sanity WORDS (`heading` / `body`) beside a real
 * portrait — `heroMediaId` is a Sanity-held reference to OUR Postgres `Media` uuid, resolved to
 * the live row that owns the human-written alt text (NN-03, never a name-only alt). The link
 * `Read the studio story` → `/studio` is a plain inert `<a href>` (the route lands in phase 14).
 *
 * A server component (§4). A Postgres failure resolving the portrait omits the whole module and
 * `/` still returns 200 (§2.4); words with no portrait still render (the maker's voice is the
 * point, the photo is the accompaniment). A module with neither words nor portrait is omitted —
 * there is nothing honest to show.
 */
const MAKER_IMAGE_SIZES = '(min-width: 1024px) 40vw, 100vw';

export async function MakerModule({ module }: { readonly module: HomeModuleView }) {
  let portrait: Media | null = null;
  try {
    if (module.heroMediaId !== undefined) {
      const rows = await homeRepository.getMediaByIds([module.heroMediaId]);
      portrait = rows[0] ?? null;
    }
  } catch (error) {
    reportHomeModuleFailure('MAKER', error);
    return null;
  }

  const hasWords = module.headline !== undefined || module.body !== undefined;
  if (!hasWords && portrait === null) return null;

  // Alt: the Sanity words-layer `heroAltText` when present, else the Media's own sentence (NN-03).
  const image =
    portrait === null ? null : homeImageSlice(portrait, MAKER_IMAGE_SIZES, module.heroAltText);

  return (
    <section
      className="ui-home-module ui-home-section"
      data-reveal=""
      data-home-module="MAKER"
      aria-labelledby="home-maker-heading"
    >
      <Container width="content">
        <div className="ui-home-maker">
          <ImageFrame
            source={image}
            seed={portrait?.id ?? 'home-maker'}
            frameClassName="ui-home-maker__frame"
            imageClassName="ui-home-maker__image"
            loading="lazy"
            decoding="async"
          />
          <div className="ui-home-maker__body">
            <h2 id="home-maker-heading" className="font-display text-heading-l text-ink-primary">
              {module.headline ?? 'From the studio'}
            </h2>
            {module.body !== undefined && (
              <p className="max-w-prose text-body-l text-ink-secondary">{module.body}</p>
            )}
            {/* /studio is phase 14's — an inert link today, the correct output of this phase. */}
            <a className="ui-link ui-link--standalone text-label" href="/studio">
              Read the studio story
            </a>
          </div>
        </div>
      </Container>
    </section>
  );
}
