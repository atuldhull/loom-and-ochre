'use client';

import type { FacetGroup } from '@repo/core';
import { useEffect, useRef, useState } from 'react';

import { FacetSheet, type SheetInit } from './facet-sheet';
import { SortSheet } from './sort-sheet';

/**
 * The mobile sticky filter/sort bar (phase 7E §2.3; PRD §6.4.6) — two 50/50 buttons in the
 * thumb zone, `Filter (3)` carrying the applied-value count. Hidden at ≥ `bp.lg` (the rail
 * takes over) and rendered only after hydration: both buttons open `<dialog>`s, which need
 * JS — a dead control in server HTML would be a lie (the load-more posture). The JS-off
 * facet path is the rail, restored below lg by listing-page's `<noscript>` style.
 *
 * §6.4.6: the bar appears once the grid's first row scrolls past (an IntersectionObserver on
 * the first card); on a gridless render (zero results) it shows at once — loosening a filter
 * is exactly what that page is for.
 */
export function StickyFilterBar({
  basePath,
  groups,
  init,
  sort,
  preserved,
  appliedCount,
  initialCount,
}: {
  readonly basePath: string;
  readonly groups: readonly FacetGroup[];
  readonly init: SheetInit;
  readonly sort: string;
  readonly preserved: readonly (readonly [string, string])[];
  readonly appliedCount: number;
  readonly initialCount: number;
}) {
  const [mounted, setMounted] = useState(false);
  const [pastFirstRow, setPastFirstRow] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const filterTriggerRef = useRef<HTMLButtonElement>(null);
  const sortTriggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setMounted(true);
    const firstCard = // The card itself: a painting grid's <li> is `display: contents` and has no box.
    document.querySelector('.ui-product-grid > li > *');
    if (firstCard === null) {
      setPastFirstRow(true);
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => {
      const entry = entries[0];
      if (entry !== undefined) {
        setPastFirstRow(!entry.isIntersecting && entry.boundingClientRect.top < 0);
      }
    });
    observer.observe(firstCard);
    return () => {
      observer.disconnect();
    };
  }, []);

  if (groups.length === 0) return null;

  return (
    <>
      {mounted && pastFirstRow && (
        <div className="ui-filter-bar">
          <button
            type="button"
            ref={filterTriggerRef}
            className="ui-button ui-button--secondary ui-button--md"
            aria-haspopup="dialog"
            aria-expanded={filterOpen}
            onClick={() => {
              setFilterOpen(true);
            }}
          >
            <span className="ui-button__label">
              Filter{appliedCount > 0 ? ` (${String(appliedCount)})` : ''}
            </span>
          </button>
          <button
            type="button"
            ref={sortTriggerRef}
            className="ui-button ui-button--secondary ui-button--md"
            aria-haspopup="dialog"
            aria-expanded={sortOpen}
            onClick={() => {
              setSortOpen(true);
            }}
          >
            <span className="ui-button__label">Sort</span>
          </button>
        </div>
      )}
      <FacetSheet
        basePath={basePath}
        groups={groups}
        init={init}
        sort={sort}
        initialCount={initialCount}
        open={filterOpen}
        onClose={() => {
          setFilterOpen(false);
          // The platform already restores focus to the invoker; said explicitly (F-2, the
          // menu-sheet posture) so a refactor cannot quietly lose it.
          filterTriggerRef.current?.focus();
        }}
      />
      <SortSheet
        basePath={basePath}
        sort={sort}
        preserved={preserved}
        open={sortOpen}
        onClose={() => {
          setSortOpen(false);
          sortTriggerRef.current?.focus();
        }}
      />
    </>
  );
}
