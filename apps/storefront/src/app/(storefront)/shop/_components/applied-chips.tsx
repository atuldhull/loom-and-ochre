import Link from 'next/link';

import type { AppliedFilter } from '../_lib/applied-filters';

/**
 * The applied-filter chips (phase 7E §2.4; PRD §6.4.5) — one chip per selected VALUE, never
 * per facet. Each chip is a real `<a href>` to the URL with that value removed (crawlable,
 * works with JS off), progressively enhanced by `next/link` to a client-side navigation so a
 * removal is a same-page update that pushes history and lets the live region announce.
 *
 * The WHOLE chip is the remove control — one target, comfortably past the 24×24 floor
 * (WCAG 2.5.8) — with the accessible name "Remove filter: Indigo" (A11Y-001). "Clear all"
 * appears only at ≥ 2 chips and clears every facet and nothing else (sort survives).
 */
export function AppliedChips({
  filters,
  clearAllHref,
}: {
  readonly filters: readonly AppliedFilter[];
  readonly clearAllHref: string;
}) {
  if (filters.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2" data-slot="applied-chips">
      <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
        {filters.map((filter) => (
          <li key={`${filter.param}:${filter.value}`}>
            <Link
              prefetch={false}
              href={filter.removeHref}
              aria-label={`Remove filter: ${filter.label}`}
              className="inline-flex min-h-8 items-center gap-2 rounded-pill border border-line-strong bg-accent-wash px-3 text-body-s text-ink-primary hover:border-ink-primary"
            >
              <span>{filter.label}</span>
              <span aria-hidden="true">×</span>
            </Link>
          </li>
        ))}
      </ul>
      {filters.length >= 2 && (
        <Link
          prefetch={false}
          href={clearAllHref}
          className="inline-flex min-h-8 items-center text-body-s text-ink-secondary underline hover:text-accent-hover"
        >
          Clear all
        </Link>
      )}
    </div>
  );
}
