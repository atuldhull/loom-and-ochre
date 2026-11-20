'use client';

import { ImageFrame } from '../media/image-frame';
import { useEffect, useState } from 'react';

import { cn } from '../cn';
import { MenuSheet } from './menu-sheet';
import { NavPanel } from './nav-panel';

/**
 * The header — FR-DS-085, FR-DS-036, FR-MOB-001.
 *
 * `position: sticky`, **never `fixed`** (FR-DS-085). Sticky participates in layout, so it cannot
 * overlap content it does not know about; fixed can, and does, and then covers a focused element
 * (WCAG 2.4.11).
 *
 * The breakpoint that governs is **`lg` (1024px)**, not `md`: the compact header and the sheet run
 * all the way up to 1023px, so a tablet in portrait gets the thumb-reachable sheet rather than a
 * cramped desktop row. Both headers are in the DOM and the inactive one is `display: none`, which
 * is what keeps it out of the tab order.
 *
 * Scroll behaviour (FR-DS-036), at **every** breakpoint:
 *   - at scroll-top: flat, `elevation.0`;
 *   - past 80px:     `surface.page` fill + `elevation.1`;
 *   - past 240px:    hides on scroll-down, reveals on scroll-up.
 *   - It never slams and it never snaps.
 *
 * Under `prefers-reduced-motion: reduce` it **never hides and never translates** — the fill and the
 * elevation still change, instantly, because reduced motion removes movement, not feedback
 * (A11Y-200).
 *
 * The header carries NO action icons in M1 (RELEASE-PLAN deviation D1). FR-DS-085's Search /
 * Wishlist / Cart set all pointed at routes that do not exist yet — `/cart` (phase 17), `/wishlist`
 * (phase 41) — and there is no search route in M1 (phase 11 is M3). A cart icon with no cart, a
 * wishlist icon with no wishlist and a magnifying glass with no search are three lies; none is
 * shown. They return with their phases. Navigation to the shop lives in the `Shop ▾` panel (and,
 * on mobile, the menu sheet); Account is satisfied by the footer/sheet when M4 ships it.
 */

const ELEVATE_AFTER_PX = 80;
const HIDE_AFTER_PX = 240;

export function Header({
  brandName,
  logoSrc = null,
}: {
  brandName: string;
  /** The studio's logo mark (decorative — the name beside it is the link's accessible name). */
  logoSrc?: string | null;
}) {
  const [elevated, setElevated] = useState(false);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let lastY = window.scrollY;
    let frame = 0;

    function read() {
      frame = 0;
      const y = window.scrollY;

      setElevated(y > ELEVATE_AFTER_PX);

      if (reducedMotion.matches) {
        // A11Y-200 / FR-DS-036: it never hides and never translates under reduced motion.
        setHidden(false);
      } else if (y <= HIDE_AFTER_PX) {
        setHidden(false);
      } else if (y > lastY) {
        setHidden(true);
      } else if (y < lastY) {
        setHidden(false);
      }

      lastY = y;
    }

    function onScroll() {
      // One read per frame. A scroll handler that reads layout on every event is how a premium
      // site starts feeling like a cheap one (NN-08, INP).
      if (frame === 0) frame = window.requestAnimationFrame(read);
    }

    read();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (frame !== 0) window.cancelAnimationFrame(frame);
    };
  }, []);

  const wordmark = (
    <a className="ui-header__wordmark" href="/">
      {logoSrc !== null && (
        <ImageFrame
          source={{ src: logoSrc, alt: '', width: 36, height: 39 }}
          seed="logo"
          ratio="36 / 39"
          decorative
          motif="none"
          frameClassName="ui-header__logo"
          imageClassName="ui-header__logo-img"
          decoding="async"
        />
      )}
      <span>{brandName}</span>
    </a>
  );

  return (
    <header
      className={cn('ui-header', elevated && 'ui-header--elevated', hidden && 'ui-header--hidden')}
    >
      {/* >= lg. `Collections` (no index route exists — only `/collections/[slug]`) and
          `Commissions` (M4) are removed: M1 links nothing to a route that does not exist (D1). */}
      <div className="ui-header__row ui-header__row--desktop">
        <nav className="ui-header__nav" aria-label="Primary">
          <NavPanel />
          <a className="ui-header__nav-link" href="/journal">
            Journal
          </a>
          <a className="ui-header__nav-link" href="/studio">
            Studio
          </a>
          <a className="ui-header__nav-link" href="/pages/events">
            Events
          </a>
        </nav>

        {wordmark}

        {/* Empty in M1 — the Search / Wishlist / Cart icons are gone (D1). The cell holds the
            grid's third column so the wordmark stays centred. */}
        <div className="ui-header__actions" />
      </div>

      {/* < lg */}
      <div className="ui-header__row ui-header__row--compact">
        <MenuSheet />
        {wordmark}
        <div className="ui-header__actions" />
      </div>
    </header>
  );
}
