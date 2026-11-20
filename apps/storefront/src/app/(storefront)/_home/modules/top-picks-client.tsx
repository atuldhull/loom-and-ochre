'use client';

import { ImageFrame } from '@repo/ui';
import { useCallback, useEffect, useRef, useState } from 'react';

export type TopPick = {
  readonly id: string;
  readonly href: string;
  readonly title: string;
  readonly subtitle: string | null;
  readonly price: string;
  readonly image: {
    readonly src: string;
    readonly srcSet: string | null;
    readonly alt: string;
    readonly width: number;
    readonly height: number;
  };
};

const INTERVAL_MS = 5000;

/**
 * The client half of "Top picks": one painting at a time, cross-fading every five seconds.
 *
 * - Pauses while the pointer is over it or focus is inside it, and never auto-advances for
 *   `prefers-reduced-motion` (WCAG 2.2.2: moving content can be paused — the button does it too).
 * - Every slide is a link to its painting; arrows and dots move by hand.
 * - Visibility is a CLASS (`is-active`), never an inline style: the public CSP drops inline styles.
 * - Images keep their own shape (`object-fit: contain`) — a painting is never cropped.
 */
export function TopPicksSlideshow({ picks }: { readonly picks: readonly TopPick[] }) {
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(true);
  const rootRef = useRef<HTMLElement | null>(null);
  const count = picks.length;

  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = (): void => {
      setReducedMotion(query.matches);
    };
    sync();
    query.addEventListener('change', sync);
    return () => {
      query.removeEventListener('change', sync);
    };
  }, []);

  const go = useCallback(
    (next: number) => {
      setActive(((next % count) + count) % count);
    },
    [count],
  );

  useEffect(() => {
    if (paused || userPaused || reducedMotion) return undefined;
    const timer = window.setTimeout(() => {
      go(active + 1);
    }, INTERVAL_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [active, go, paused, reducedMotion, userPaused]);

  const playing = !(paused || userPaused || reducedMotion);

  return (
    <section
      ref={rootRef}
      className="ui-top-picks"
      aria-roledescription="carousel"
      aria-labelledby="top-picks-title"
      onMouseEnter={() => {
        setPaused(true);
      }}
      onMouseLeave={() => {
        setPaused(false);
      }}
      onFocus={() => {
        setPaused(true);
      }}
      onBlur={(event) => {
        if (!rootRef.current?.contains(event.relatedTarget)) setPaused(false);
      }}
    >
      <div className="ui-top-picks__head">
        <h2 id="top-picks-title" className="ui-top-picks__title">
          Top picks
        </h2>
        <p className="ui-top-picks__dek">Straight from the studio — one painting at a time.</p>
      </div>

      <div className="ui-top-picks__stage" aria-live={playing ? 'off' : 'polite'}>
        {picks.map((pick, index) => (
          <a
            key={pick.id}
            href={pick.href}
            className={index === active ? 'ui-top-picks__slide is-active' : 'ui-top-picks__slide'}
            aria-hidden={index === active ? undefined : true}
            tabIndex={index === active ? 0 : -1}
            aria-roledescription="slide"
            aria-label={`${String(index + 1)} of ${String(count)}: ${pick.title}, ${pick.price}`}
          >
            <ImageFrame
              source={{ ...pick.image, sizes: '(min-width: 1024px) 60vw, 100vw' }}
              seed={pick.id}
              motif="none"
              frameClassName="ui-top-picks__frame"
              imageClassName="ui-top-picks__img"
              loading={index === 0 ? 'eager' : 'lazy'}
              decoding="async"
            />
            <span className="ui-top-picks__caption">
              <span className="ui-top-picks__name">{pick.title}</span>
              {pick.subtitle !== null && <span className="ui-top-picks__sub">{pick.subtitle}</span>}
              <span className="ui-top-picks__price">{pick.price}</span>
            </span>
          </a>
        ))}
      </div>

      <div className="ui-top-picks__controls">
        <button
          type="button"
          className="ui-top-picks__btn"
          aria-label="Previous painting"
          onClick={() => {
            go(active - 1);
          }}
        >
          ‹
        </button>
        <div className="ui-top-picks__dots" role="group" aria-label="Choose a painting">
          {picks.map((pick, index) => (
            <button
              key={pick.id}
              type="button"
              className={index === active ? 'ui-top-picks__dot is-active' : 'ui-top-picks__dot'}
              aria-label={`Show ${pick.title}`}
              aria-current={index === active ? 'true' : undefined}
              onClick={() => {
                go(index);
              }}
            />
          ))}
        </div>
        <button
          type="button"
          className="ui-top-picks__btn"
          aria-label="Next painting"
          onClick={() => {
            go(active + 1);
          }}
        >
          ›
        </button>
        {!reducedMotion && (
          <button
            type="button"
            className="ui-top-picks__btn ui-top-picks__btn--text"
            onClick={() => {
              setUserPaused((value) => !value);
            }}
          >
            {userPaused ? 'Play' : 'Pause'}
          </button>
        )}
      </div>
    </section>
  );
}
