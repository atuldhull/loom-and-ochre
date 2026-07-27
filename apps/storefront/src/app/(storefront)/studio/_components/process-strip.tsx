'use client';

/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- the two accessibility rules are in direct
   tension on a scroll container, and the AUDIT wins: WCAG 2.1.1 (axe `scrollable-region-focusable`)
   REQUIRES a scrollable region to be keyboard-reachable, which for a non-interactive element means
   exactly `tabindex=0`. This rule's default allowlist is `tabpanel` only, so `role="region"` — the
   correct role for a labelled scrollable area — trips it. Measured live: WITH the attribute axe is
   clean; WITHOUT it axe reports a serious violation. The scope is this one viewport element. */

import { ImageFrame, VisuallyHidden } from '@repo/ui';
import { useCallback, useRef, useState } from 'react';

/**
 * The process strip — "the hands" (phase 14d §2B; PRD §5.1.16 mobile deltas, AC 5c).
 *
 * §5.1.16's mobile delta demands a SWIPEABLE strip — but a swipe-only carousel is unreachable by
 * keyboard and is a flat A11Y failure (WCAG 2.2 AA, canon §7 rule 3). So this is a native
 * scroll-snap strip (swipe and trackpad work, and it still scrolls with JS off) PLUS real
 * `<button>` arrows and a visible `3 / 5` count — never swipe-only. The arrows are ≥ 24×24 px, are
 * ordinary focusable buttons with real accessible names, and move one still at a time; the count is
 * announced politely as it changes, so a screen-reader user always knows where they are.
 *
 * The URLs arrive pre-built from the server (canon §3 — the browser never builds a vendor URL), and
 * every still carries human-written alt text plus its caption as the step (NN-03, rule 5). Motion
 * respects `prefers-reduced-motion`: the scroll is instant rather than smooth when reduce is set
 * (canon §5 — the object moves, the interface does not).
 */

export type ProcessStillView = {
  /** Cloudinary URL, built on the server — `null` when the DAM is unconfigured (15e §2.1.2). */
  readonly src: string | null;
  /** The Media public id — the placeholder motif's stable seed (15e §2.3). */
  readonly seed: string;
  /** Human-written alt describing what is in the picture — never her name, never the brand (NN-03). */
  readonly alt: string;
  readonly width: number;
  readonly height: number;
  /** The step this still shows, rendered as the visible caption. */
  readonly caption: string;
};

export function ProcessStrip({ stills }: { readonly stills: readonly ProcessStillView[] }) {
  /** The SCROLL container (a `<div role="region">`, not the list — see the markup note below). */
  const viewportRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [index, setIndex] = useState(0);
  const total = stills.length;

  /** Scroll the strip to `next`, clamped, and move the visible count with it. */
  const goTo = useCallback(
    (next: number) => {
      const clamped = Math.min(Math.max(next, 0), total - 1);
      setIndex(clamped);
      const viewport = viewportRef.current;
      const list = listRef.current;
      if (viewport === null || list === null) return;
      const item = list.children[clamped];
      if (!(item instanceof HTMLElement)) return;
      // Rect maths, not `offsetLeft`: the item's offsetParent is not necessarily the scroll
      // container, so measuring the gap between the two live rects is the reliable form.
      const left =
        viewport.scrollLeft +
        (item.getBoundingClientRect().left - viewport.getBoundingClientRect().left);
      // canon §5: reduced motion ⇒ no animated scroll at all, never a slower one.
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      viewport.scrollTo({ left, behavior: reduce ? 'auto' : 'smooth' });
    },
    [total],
  );

  /** Keep the count truthful when the visitor swipes or trackpad-scrolls instead of using the arrows. */
  const onScroll = useCallback(() => {
    const viewport = viewportRef.current;
    const list = listRef.current;
    if (viewport === null || list === null) return;
    const viewportLeft = viewport.getBoundingClientRect().left;
    let nearest = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let i = 0; i < list.children.length; i++) {
      const item = list.children[i];
      if (!(item instanceof HTMLElement)) continue;
      const distance = Math.abs(item.getBoundingClientRect().left - viewportLeft);
      if (distance < bestDistance) {
        bestDistance = distance;
        nearest = i;
      }
    }
    setIndex(nearest);
  }, []);

  return (
    <div className="ui-studio-process">
      {/* A scroll container must itself be reachable and scrollable from the keyboard (WCAG 2.1.1;
          axe `scrollable-region-focusable`): `tabindex=0` puts it in the tab order and the arrow
          keys then pan it, INDEPENDENTLY of the buttons below.
          The container is a labelled `<div role="region">`, NOT the `<ul>` — two reasons, both
          caught in review: a `role` on the list would override its implicit `role="list"` and
          orphan every `<li>` (axe `listitem`), and `tabindex` on a non-interactive `<ul>` is a
          lint error in its own right (jsx-a11y/no-noninteractive-tabindex). Separating the
          scroll/focus concern from the list keeps both semantics intact. */}
      <div
        className="ui-studio-process__viewport"
        ref={viewportRef}
        onScroll={onScroll}
        tabIndex={0}
        role="region"
        aria-label="Process stills — how a piece is made"
      >
        <ul className="ui-studio-process__strip" ref={listRef}>
          {stills.map((still) => (
            <li className="ui-studio-process__item" key={still.seed}>
              <figure className="ui-studio-process__figure">
                {/* Phase 15e: the ONE image component. */}
                <ImageFrame
                  source={
                    still.src === null
                      ? null
                      : {
                          src: still.src,
                          alt: still.alt,
                          width: still.width,
                          height: still.height,
                        }
                  }
                  seed={still.seed}
                  frameClassName="ui-studio-process__frame"
                  imageClassName="ui-studio-process__image"
                  loading="lazy"
                  decoding="async"
                  fetchPriority="low"
                />
                <figcaption className="ui-studio-process__caption text-body-s text-ink-secondary">
                  {still.caption}
                </figcaption>
              </figure>
            </li>
          ))}
        </ul>
      </div>

      {/* The controls: real buttons + a visible count. NEVER swipe-only (AC 5c). Rendered only
          when there is more than one still — one still needs no navigation. */}
      {total > 1 && (
        <div className="ui-studio-process__controls">
          <button
            type="button"
            className="ui-studio-process__arrow"
            onClick={() => {
              goTo(index - 1);
            }}
            disabled={index === 0}
          >
            {/* A real accessible name, not an icon-only glyph. */}
            <span aria-hidden="true">←</span>
            <VisuallyHidden>Previous step</VisuallyHidden>
          </button>
          <p className="ui-studio-process__count text-body-s text-ink-muted" aria-live="polite">
            {/* The honest position, e.g. "3 / 5" — the visible count §5.1.16 asks for. */}
            {`${String(index + 1)} / ${String(total)}`}
            <VisuallyHidden>{` — step ${String(index + 1)} of ${String(total)}`}</VisuallyHidden>
          </p>
          <button
            type="button"
            className="ui-studio-process__arrow"
            onClick={() => {
              goTo(index + 1);
            }}
            disabled={index === total - 1}
          >
            <span aria-hidden="true">→</span>
            <VisuallyHidden>Next step</VisuallyHidden>
          </button>
        </div>
      )}
    </div>
  );
}
