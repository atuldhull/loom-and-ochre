'use client';

// 'use client': the ONLY client component on `/` (§4 — the scroll-reveal observer is the one
// plausible one). It renders nothing; it only arms below-the-fold modules for the reveal.
import { useEffect } from 'react';

/**
 * The scroll-reveal controller (phase 13b UX-001, AC 7). Reveal is a PROGRESSIVE ENHANCEMENT
 * on already-rendered HTML: with JS off, under `prefers-reduced-motion: reduce`, or under a
 * Save-Data hint, this never runs, no module is ever hidden, and every module is in the DOM and
 * visible (a crawler and a JS-off visitor see the whole page). It must never be the reason a
 * module is invisible.
 *
 * The mechanism, deliberately flash-free: a module already in the viewport on load (the hero) is
 * revealed immediately with no animation; only modules BELOW the fold are armed (hidden) and
 * then revealed once, on intersection. So the hero never flickers, and nothing above the fold is
 * ever hidden even for a frame.
 */
export function HomeRevealController() {
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (!('IntersectionObserver' in window)) return;
    // Save-Data: treat a data-saver hint exactly like reduced motion (AC 7).
    const connection = (navigator as { connection?: { saveData?: boolean } }).connection;
    if (connection?.saveData === true) return;

    const nodes = Array.from(document.querySelectorAll<HTMLElement>('[data-reveal]'));
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-revealed');
            observer.unobserve(entry.target);
          }
        }
      },
      { rootMargin: '0px 0px -10% 0px' },
    );

    let armedIndex = 0;
    for (const node of nodes) {
      const rect = node.getBoundingClientRect();
      if (rect.top < window.innerHeight) {
        // Already visible on load — reveal at once, no arm, no animation (the hero path).
        node.classList.add('is-revealed');
      } else {
        // Set --reveal-index so a cluster revealing together staggers by 60 ms (UX-001). Capped
        // at 3 (modulo 4) so a module scrolled to much later never carries a multi-second delay —
        // the stagger is a grace note, never a wait.
        node.style.setProperty('--reveal-index', String(armedIndex % 4));
        armedIndex += 1;
        node.classList.add('reveal-armed');
        observer.observe(node);
      }
    }

    return () => observer.disconnect();
  }, []);

  return null;
}
