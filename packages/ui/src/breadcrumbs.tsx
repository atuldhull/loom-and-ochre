/**
 * Breadcrumbs — phase 07c §2.6, lifted from `shop/_components` in phase 08b (the PDP shares
 * it) and MOVED to `ui/` in phase 13a (the collection page is the third consumer; the phase
 * file's rule: one breadcrumbs component, under `ui/` — never a fork). The VISIBLE trail
 * only: the `BreadcrumbList` JSON-LD that must match this trail is emitted by the routes
 * that need it.
 *
 * `href: null` renders a plain text node. Only the LAST item carries `aria-current="page"` —
 * phase 13a introduces a non-link crumb mid-trail (`Collections`, whose index route does not
 * exist yet), and a middle crumb is not the current page.
 *
 * `condensed` is the PDP variant (PRD §7.30): below `bp.md` the trail collapses to one level
 * up with a left chevron — like `‹ Tree of Life` — while the full trail stays in the
 * DOM for AT (the clip-rect, never `display: none`).
 */

import { cn } from './cn';

export type Crumb = {
  readonly label: string;
  /** `null` renders as plain text, never a link (the current page, or a route not yet built). */
  readonly href: string | null;
};

export function Breadcrumbs({
  items,
  condensed = false,
}: {
  readonly items: readonly Crumb[];
  /** PRD §7.30 mobile: collapse to one level up below `bp.md`. The PDP passes true. */
  readonly condensed?: boolean;
}) {
  const parentIndex = items.length - 2;
  return (
    <nav aria-label="Breadcrumb" className="text-body-s">
      <ol className="m-0 flex list-none flex-wrap items-center gap-2 p-0">
        {items.map((item, index) => {
          const isCondensedParent = condensed && index === parentIndex && item.href !== null;
          const hideOnMobile = condensed && !isCondensedParent;
          const isCurrent = index === items.length - 1;
          return (
            <li
              key={item.label}
              // §7.30: the full trail stays in the DOM for AT, visually collapsed below md —
              // the clip-rect (`sr-only`), never `display: none`.
              className={cn('flex items-center gap-2', hideOnMobile && 'max-md:sr-only')}
            >
              {index > 0 && (
                <span
                  aria-hidden="true"
                  className={cn('text-ink-muted', condensed && 'max-md:hidden')}
                >
                  /
                </span>
              )}
              {isCondensedParent && (
                <span aria-hidden="true" className="text-ink-muted md:hidden">
                  {'‹'}
                </span>
              )}
              {item.href !== null ? (
                // A11Y-204: the row is at least 24px tall, so the target meets the AA floor.
                <a
                  className="ui-link ui-link--quiet inline-flex min-h-6 items-center"
                  href={item.href}
                >
                  {item.label}
                </a>
              ) : (
                <span aria-current={isCurrent ? 'page' : undefined} className="text-ink-secondary">
                  {item.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
