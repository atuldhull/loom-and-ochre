import type { HomeModuleView, Media } from '@repo/core';
import { homeRepository } from '@repo/db/repositories/home';
import { Container, ImageFrame } from '@repo/ui';

import { reportHomeModuleFailure } from '../../../../lib/observability';
import { homeImageSlice } from '../../../../lib/home/media';

/**
 * The PROCESS module (phase 13c §2.3; PRD §5.1.1). Sanity WORDS (`heading` / `body`) above three
 * real `PROCESS`-role stills — a "how it is made" montage read from Postgres (DM-10), each from a
 * distinct published Product, newest first. The link `How it is made` → `/pages/process` is a
 * plain inert `<a href>` (the route lands later; `PAGE-020` is an assumption slug).
 *
 * Each still is a `<figure>`: the descriptive, human-written `Media.altText` (NN-03) is the img's
 * accessible name for a screen reader, and the SAME sentence is the sighted visitor's visible
 * caption — the caption is `aria-hidden` so assistive tech reads it once, via the alt, not twice.
 *
 * A server component (§4). A Postgres failure omits the whole module and `/` still returns 200
 * (§2.4). A module with neither words nor stills is omitted — nothing honest to show.
 */
const PROCESS_STILL_COUNT = 3;
const PROCESS_IMAGE_SIZES = '(min-width: 1024px) 30vw, 90vw';

export async function ProcessModule({ module }: { readonly module: HomeModuleView }) {
  let stills: readonly Media[] = [];
  try {
    stills = await homeRepository.listProcessStills(PROCESS_STILL_COUNT);
  } catch (error) {
    reportHomeModuleFailure('PROCESS', error);
    return null;
  }

  const hasWords = module.headline !== undefined || module.body !== undefined;
  if (!hasWords && stills.length === 0) return null;

  return (
    <section
      className="ui-home-module ui-home-section"
      data-reveal=""
      data-home-module="PROCESS"
      aria-labelledby="home-process-heading"
    >
      <Container width="content" className="flex flex-col gap-8">
        <div className="ui-home-section__head">
          <div className="flex flex-col gap-3">
            <h2 id="home-process-heading" className="font-display text-heading-l text-ink-primary">
              {module.headline ?? 'How it is made'}
            </h2>
            {module.body !== undefined && (
              <p className="max-w-prose text-body-l text-ink-secondary">{module.body}</p>
            )}
          </div>
          {/* D1 (14g): there is no `/pages/process` — the nine launch slugs do not include it,
              so that link 404'd. The story of how the work is made is on `/pages/about`, which
              exists; nothing in M1 links to a route that does not. */}
          <a className="ui-link ui-link--standalone text-label" href="/pages/about">
            How it is made
          </a>
        </div>
        {stills.length > 0 && (
          <ol className="ui-home-process__steps">
            {stills.map((media) => {
              const image = homeImageSlice(media, PROCESS_IMAGE_SIZES);
              return (
                <li key={media.id} className="ui-home-process__step">
                  <figure className="ui-home-process__figure">
                    <ImageFrame
                      source={image}
                      seed={media.id}
                      frameClassName="ui-home-process__frame"
                      imageClassName="ui-home-process__image"
                      loading="lazy"
                      decoding="async"
                    />
                    {/* The descriptive alt already carries this sentence into the a11y tree, so the
                        visible caption is hidden from AT to avoid a double read (WCAG H2 guidance). */}
                    <figcaption className="ui-home-process__caption text-body-s" aria-hidden="true">
                      {media.altText}
                    </figcaption>
                  </figure>
                </li>
              );
            })}
          </ol>
        )}
      </Container>
    </section>
  );
}
