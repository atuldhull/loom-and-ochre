'use client';

import { Button } from '@repo/ui';
import { useEffect, useRef, useState } from 'react';

/**
 * "Load more", the History API and scroll restoration (phase 7D §2.5; PRD §15.5 FR-MOB-006,
 * §4.2 FLOW-02.3/02.4) — the ONE client island on the PLP.
 *
 * The numbered `<a href="?page=n">` anchors (7C) remain the crawlable, JS-off path; this
 * island renders its button only after hydration, so a JS-off visitor never sees a dead
 * control. "Load more" fetches the next page's OWN server-rendered HTML and appends its
 * card `<li>`s into the existing grid — the server's rendering is the only rendering; no
 * card is ever re-rendered client-side, no card data is ever cached (it is not ours to
 * cache). Never infinite scroll (the footer must stay reachable, WCAG 3.2.6).
 *
 * sessionStorage holds `{ scrollY, pagesLoaded }` and NOTHING else, under
 * `lo.plp.<routeKey>` where routeKey is the pathname + the CANONICAL query string
 * (`lo.` is the PRD's own storage namespace, not brand copy — D3 does not apply).
 * The same filter state always maps to the same key whatever order the user typed it in,
 * because every URL this island pushes IS canonical (built by `pageHref` server-side).
 *
 * Defensive selector note: only real cards contain `.ui-product-card__link` (the 07c
 * skeleton trap) — the PLP renders blocking since 7D, but should a streamed fallback ever
 * return, skeleton `<li>`s still cannot survive the filter below.
 */

type Stored = { readonly scrollY: number; readonly pagesLoaded: number };

const GRID_SELECTOR = 'ul.ui-product-grid';
const CARD_LINK_SELECTOR = '.ui-product-card__link';

function storageKey(href: string): string {
  return `lo.plp.${encodeURIComponent(href)}`;
}

function currentHref(): string {
  return `${window.location.pathname}${window.location.search}`;
}

function readStored(key: string): Stored | null {
  try {
    const raw = window.sessionStorage.getItem(key);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const candidate = parsed as { scrollY?: unknown; pagesLoaded?: unknown };
    if (typeof candidate.scrollY !== 'number' || typeof candidate.pagesLoaded !== 'number') {
      return null;
    }
    return { scrollY: candidate.scrollY, pagesLoaded: candidate.pagesLoaded };
  } catch {
    return null; // storage disabled or vandalised — restoration is best-effort
  }
}

function writeStored(key: string, value: Stored): void {
  try {
    window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage full/disabled — the page still works, only restoration degrades
  }
}

function findGrid(): HTMLUListElement | null {
  return document.querySelector<HTMLUListElement>(GRID_SELECTOR);
}

/** Fetch a PLP page and return its REAL card `<li>`s (never the skeleton fallback's). */
async function fetchPageCards(href: string): Promise<HTMLLIElement[]> {
  const response = await fetch(href);
  if (!response.ok) throw new Error(`PLP page fetch failed: ${String(response.status)}`);
  const html = await response.text();
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return [...doc.querySelectorAll<HTMLLIElement>(`${GRID_SELECTOR} > li`)].filter(
    (li) => li.querySelector(CARD_LINK_SELECTOR) !== null,
  );
}

/** The 1-based page number of a canonical URL of ours (absent ⇒ page 1). */
function pageOfHref(href: string): number {
  const match = /[?&]page=(\d+)/.exec(href);
  return match === null ? 1 : Number(match[1]);
}

export function LoadMore({
  page,
  pageCount,
  pageSize,
  pageHrefs,
}: {
  /** The server-rendered page (already normalised by `parseFacets`; may be past the end). */
  readonly page: number;
  readonly pageCount: number;
  readonly pageSize: number;
  /** Canonical hrefs for pages 1..pageCount, built server-side by `pageHref` — index n−1. */
  readonly pageHrefs: readonly string[];
}) {
  // Hydration gate: the button appears only when JS actually runs (zero-JS baseline —
  // the numbered anchors are the fallback, and a dead button would be a lie).
  const [enhanced, setEnhanced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [lastLoaded, setLastLoaded] = useState(page);
  const firstLoadedRef = useRef(page);
  const lastLoadedRef = useRef(page);

  const persist = () => {
    writeStored(storageKey(currentHref()), {
      scrollY: window.scrollY,
      pagesLoaded: lastLoadedRef.current - firstLoadedRef.current + 1,
    });
  };

  /** Prepend pages [first .. firstLoadedRef−1] in order, keeping the grid's card order true. */
  const prependEarlierPages = async (first: number): Promise<void> => {
    for (let n = firstLoadedRef.current - 1; n >= first; n -= 1) {
      const href = pageHrefs[n - 1];
      if (href === undefined) return;
      const cards = await fetchPageCards(href);
      const grid = findGrid();
      if (grid === null) return;
      const anchor = grid.firstElementChild;
      for (const li of cards) grid.insertBefore(document.importNode(li, true), anchor);
      firstLoadedRef.current = n;
    }
  };

  // FLOW-02.3 — back-navigation (and refresh, FR-MOB-006) restores every loaded page and the
  // exact scroll offset. Cross-document returns land here as a fresh load whose navigation
  // type is back_forward/reload; the server rendered only THIS page's cards, so the earlier
  // loaded pages are fetched back and prepended, then the scroll offset is restored.
  useEffect(() => {
    setEnhanced(true);
    const [navigation] = performance.getEntriesByType('navigation');
    const type = (navigation as PerformanceNavigationTiming | undefined)?.type;
    if (type !== 'back_forward' && type !== 'reload') return;
    const stored = readStored(storageKey(currentHref()));
    if (stored === null) return;
    let cancelled = false;
    void (async () => {
      try {
        const first = Math.max(1, page - stored.pagesLoaded + 1);
        if (!cancelled) await prependEarlierPages(first);
        if (!cancelled) window.scrollTo(0, stored.scrollY);
      } catch {
        // best-effort: the page is already a correct render of its own URL
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []); // mount-only by design

  // The scroll offset is persisted as the user scrolls (rAF-throttled, passive) so leaving
  // for a PDP at any moment finds the truth already stored.
  useEffect(() => {
    let frame = 0;
    const onScroll = () => {
      if (frame !== 0) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        persist();
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (frame !== 0) window.cancelAnimationFrame(frame);
    };
  }, []); // mount-only by design

  // Same-document traversal (the entries this island pushed): re-assemble every page the
  // target state had loaded and restore its scroll offset. Nothing here ever renders a
  // skeleton or empties the grid — missing cards are fetched FIRST and swapped in one
  // synchronous `replaceChildren` (that is what "no re-fetch flash" means).
  useEffect(() => {
    const onPopState = () => {
      // Two frames: the App Router restores its own tree on popstate; reconcile after it.
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          void (async () => {
            try {
              const stored = readStored(storageKey(currentHref()));
              if (stored === null) return;
              const targetPage = pageOfHref(currentHref());
              const first = Math.max(1, targetPage - stored.pagesLoaded + 1);
              const grid = findGrid();
              if (grid === null) return;
              const have = grid.querySelectorAll(CARD_LINK_SELECTOR).length;
              const wantAtLeast = (targetPage - first) * pageSize + 1;
              if (have < wantAtLeast) {
                const nodes: HTMLLIElement[] = [];
                for (let n = first; n <= targetPage; n += 1) {
                  const href = pageHrefs[n - 1];
                  if (href === undefined) return;
                  nodes.push(...(await fetchPageCards(href)));
                }
                grid.replaceChildren(...nodes.map((li) => document.importNode(li, true)));
              }
              firstLoadedRef.current = first;
              lastLoadedRef.current = targetPage;
              window.scrollTo(0, stored.scrollY);
            } catch {
              // best-effort — the browser's own restore already showed a correct page
            }
          })();
        });
      });
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
    };
  }, []); // mount-only by design

  const onLoadMore = async () => {
    if (busy) return;
    const next = lastLoadedRef.current + 1;
    const href = pageHrefs[next - 1];
    if (next > pageCount || href === undefined) return;
    setBusy(true);
    try {
      const cards = await fetchPageCards(href);
      const grid = findGrid();
      if (grid === null) return;
      const nodes = cards.map((li) => document.importNode(li, true));
      for (const node of nodes) grid.appendChild(node);
      lastLoadedRef.current = next;
      setLastLoaded(next);
      // PRD §15.5: the URL is pushed via the History API so back-navigation and a refresh
      // both land where the user was. Native pushState — the App Router syncs with it.
      window.history.pushState(null, '', href);
      persist();
      setAnnouncement(`${String(nodes.length)} more pieces loaded`);
      nodes[0]?.querySelector<HTMLAnchorElement>(CARD_LINK_SELECTOR)?.focus();
    } catch {
      setAnnouncement(
        'We could not load more pieces just now. The numbered pages below still work.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col items-center gap-4">
      {enhanced && lastLoaded < pageCount && (
        <Button
          type="button"
          variant="secondary"
          onClick={() => void onLoadMore()}
          loading={busy}
          loadingLabel="Loading more pieces…"
        >
          Load more
        </Button>
      )}
      {/* Polite, never assertive (constraint 4): "24 more pieces loaded" (or the honest
          count on the last page). Rendered from the start so the live region is announced;
          visually hidden — the appended cards themselves are the visible feedback. */}
      <p role="status" className="ui-visually-hidden">
        {announcement}
      </p>
    </div>
  );
}
