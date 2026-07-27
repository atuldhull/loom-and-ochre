'use client';

import { useEffect, useState } from 'react';

/**
 * The polite results announcer (phase 7E §2.7; A11Y-001 / WCAG 4.1.3) — every filter change
 * announces "Showing 12 pieces." in a `role="status"` live region.
 *
 * Facet anchors are progressively enhanced to client-side navigations (`next/link`), so a
 * filter change re-renders this component in place with a new key; the announcement is made
 * by CHANGING the region's text, which is the only thing a live region announces. The first
 * render says nothing — on a fresh page load the visible "Showing N pieces" line is read in
 * document order, and announcing it again would be noise.
 *
 * `lastKey` is module-level, not component state: if the router ever remounts the island
 * mid-session the "not the first render" memory must survive it.
 */
let lastKey: string | null = null;

export function ResultsAnnouncer({
  totalCount,
  resultsKey,
}: {
  readonly totalCount: number;
  readonly resultsKey: string;
}) {
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (lastKey !== null && lastKey !== resultsKey) {
      setMessage(`Showing ${String(totalCount)} ${totalCount === 1 ? 'piece' : 'pieces'}.`);
    }
    lastKey = resultsKey;
  }, [resultsKey, totalCount]);

  return (
    <p role="status" className="ui-visually-hidden">
      {message}
    </p>
  );
}
