import { pageHref } from '../_lib/page-href';

/**
 * Pagination — phase 07c §2.5. Numbered, REAL `<a href="?page=n">` anchors — crawlable and
 * keyboard-operable — preserving the canonical query string. Page 1 never carries `?page=1`
 * (pageHref re-canonicalises through `parseFacets`, whose rule that is). "Load more", the
 * History API and scroll restoration are 7D's; infinite scroll is never.
 *
 * The catalogue is small (41 published pieces ⇒ 2 pages), so every page number renders — a
 * windowing scheme would be speculative machinery (canon §10: boring wins).
 */
export function Pagination({
  basePath,
  canonicalQuery,
  page,
  pageCount,
}: {
  readonly basePath: string;
  readonly canonicalQuery: string;
  /** The REQUESTED page — may be past the end; the current marker only applies in range. */
  readonly page: number;
  readonly pageCount: number;
}) {
  const pages = Array.from({ length: pageCount }, (_, index) => index + 1);
  const itemClass = 'inline-flex min-h-8 min-w-8 items-center justify-center rounded-xs px-2';

  return (
    <nav aria-label="Pagination" className="text-body-m">
      <ul className="m-0 flex list-none flex-wrap items-center gap-2 p-0">
        {page > 1 && (
          <li>
            <a
              className={`${itemClass} ui-link ui-link--quiet`}
              href={pageHref(basePath, canonicalQuery, Math.min(page - 1, pageCount))}
            >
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
                aria-label={`Page ${n}`}
                className={`${itemClass} text-ink-secondary hover:text-accent-hover hover:underline`}
                href={pageHref(basePath, canonicalQuery, n)}
              >
                {n}
              </a>
            </li>
          ),
        )}
        {page < pageCount && (
          <li>
            <a
              className={`${itemClass} ui-link ui-link--quiet`}
              href={pageHref(basePath, canonicalQuery, page + 1)}
            >
              Next
            </a>
          </li>
        )}
      </ul>
    </nav>
  );
}
