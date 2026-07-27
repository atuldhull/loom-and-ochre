/**
 * JournalPagination — phase 14a §2 (AC 2). Numbered, REAL `<a href="/journal?page=n">` anchors —
 * crawlable and keyboard-operable — no infinite scroll, no client JS. Page 1 is the bare
 * `/journal` (never `?page=1`), matching the self-canonical rule (CN-4 posture).
 *
 * The repo has no shared `Pagination` in `@repo/ui` — the only one lives under `shop/_components`
 * and is coupled to catalogue facets (`pageHref` re-canonicalises through `parseFacets`), so the
 * journal index carries its own tiny, facet-free version rather than dragging facet logic onto a
 * route that has none. Same visual language and the same ≥24px targets (A11Y-204).
 */
export function JournalPagination({
  page,
  pageCount,
}: {
  /** The current in-range page. */
  readonly page: number;
  readonly pageCount: number;
}) {
  if (pageCount <= 1) return null;

  const pages = Array.from({ length: pageCount }, (_, index) => index + 1);
  const href = (n: number): string => (n <= 1 ? '/journal' : `/journal?page=${String(n)}`);
  const itemClass = 'inline-flex min-h-8 min-w-8 items-center justify-center rounded-xs px-2';

  return (
    <nav aria-label="Pagination" className="text-body-m">
      <ul className="m-0 flex list-none flex-wrap items-center gap-2 p-0">
        {page > 1 && (
          <li>
            <a className={`${itemClass} ui-link ui-link--quiet`} href={href(page - 1)}>
              Previous
            </a>
          </li>
        )}
        {pages.map((n) =>
          n === page ? (
            <li key={n}>
              <span aria-current="page" className={`${itemClass} bg-accent-wash text-ink-primary`}>
                {n}
              </span>
            </li>
          ) : (
            <li key={n}>
              <a
                aria-label={`Page ${String(n)}`}
                className={`${itemClass} text-ink-secondary hover:text-accent-hover hover:underline`}
                href={href(n)}
              >
                {n}
              </a>
            </li>
          ),
        )}
        {page < pageCount && (
          <li>
            <a className={`${itemClass} ui-link ui-link--quiet`} href={href(page + 1)}>
              Next
            </a>
          </li>
        )}
      </ul>
    </nav>
  );
}
