'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

import { cn } from '../cn';

/**
 * `CareHubSection` — one anchored section of `/pages/care` (phase 12E §2.2; PRD §5.1.26).
 *
 * The section `id` is the section's `care` Tag value, so a PDP can deep-link
 * `/pages/care#dust-gently` without a hand-maintained mapping. Below `bp.md` the section
 * collapses into an accordion (the `ui-mobile-accordion` CSS pattern — one server DOM at
 * every width); at ≥ `bp.md` the content is simply visible. A deep-link arrival EXPANDS the
 * target section and scrolls it into view, clear of the sticky header via the section's
 * `scroll-margin-top` (A11Y-005 / AC-CARE-02). This needed a hash-controlled variant of
 * `MobileAccordion`, whose state is private — same markup, same CSS classes, no second
 * visual pattern.
 *
 * The body is server-rendered `children` — in the initial HTML at every width, collapsed is
 * a CSS state, never an absent node and never a fetch (rule 5).
 */
export function CareHubSection({
  anchor,
  heading,
  children,
}: {
  /** One of the five closed `care` Tag values (AMENDMENT-02 §3) — the section id. */
  readonly anchor: string;
  readonly heading: string;
  readonly children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const sectionRef = useRef<HTMLElement | null>(null);
  const panelId = `${anchor}-panel`;

  useEffect(() => {
    // A deep-link arrival (or an in-page anchor click) expands THIS section and scrolls to
    // it. The section's scroll-margin-top keeps it clear of the sticky header (AC-CARE-02).
    // The scroll runs on the next frame AND once more shortly after: on this streamed
    // dynamic route the router's own initial scroll handling lands AFTER hydration and
    // resets to top, so a single immediate scroll is silently undone (proven live in 12E
    // verification). The retry is an instant jump — no smooth animation, nothing for
    // prefers-reduced-motion to object to.
    const timeouts: number[] = [];
    function scrollToSection() {
      sectionRef.current?.scrollIntoView({ block: 'start' });
    }
    function onArrive() {
      if (window.location.hash !== `#${anchor}`) return;
      setExpanded(true);
      requestAnimationFrame(scrollToSection);
      timeouts.push(window.setTimeout(scrollToSection, 250));
    }
    onArrive();
    window.addEventListener('hashchange', onArrive);
    return () => {
      window.removeEventListener('hashchange', onArrive);
      for (const id of timeouts) window.clearTimeout(id);
    };
  }, [anchor]);

  return (
    <section id={anchor} ref={sectionRef} className="ui-care-hub__section">
      <div className={cn('ui-mobile-accordion')}>
        <h2 className="ui-mobile-accordion__static m-0 font-display text-heading-m">{heading}</h2>
        <h2 className="ui-mobile-accordion__heading m-0">
          <button
            type="button"
            className="ui-mobile-accordion__toggle font-display text-heading-m"
            aria-expanded={expanded}
            aria-controls={panelId}
            onClick={() => {
              setExpanded((current) => !current);
            }}
          >
            {heading}
          </button>
        </h2>
        <div
          id={panelId}
          data-expanded={expanded ? 'true' : 'false'}
          className="ui-mobile-accordion__panel"
        >
          {children}
        </div>
      </div>
    </section>
  );
}
