import Link from 'next/link';

import { CONSOLE_ROOT_PATH } from '../server/console-landing';

/**
 * ConsolePlaceholder — the honest stand-in every not-yet-built destination renders (phase 34a
 * §2.5; ADM-148: "a page that exists but cannot be navigated to is a defect" — and its converse,
 * a nav link that 404s, is the same defect). Phases 35–40 replace the BODY of each placeholder,
 * never its route.
 *
 * It ECHOES the query params it is given, which is how AC-3 is proved before `/orders` exists:
 * `/orders?view=to-pack` renders `Orders · view: to-pack`, so 34c's Today rows can link with
 * `?view=…` and be tested today. It renders exactly one `<h1>` (the crawl asserts one per route)
 * and one link back to Today.
 */

/** The params a placeholder page passes straight through from Next's `searchParams`. */
export type PlaceholderQuery = Record<string, string | string[] | undefined>;

/** `view=to-pack` → `view: to-pack`; a repeated param → `view: a, b`. Absent values are skipped. */
function echoParams(query: PlaceholderQuery | undefined): string[] {
  if (query === undefined) return [];
  const parts: string[] = [];
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    const rendered = Array.isArray(value) ? value.join(', ') : value;
    parts.push(`${key}: ${rendered}`);
  }
  return parts;
}

/**
 * A placeholder ROUTE, ready to be a page's default export. Every stub route is one line —
 * `export default placeholderPage('Orders', '35')` — and every one echoes its `searchParams`, so
 * AC-3 holds on all of them, not just `/orders`. Explicit over clever: one factory, no copy-paste.
 */
export function placeholderPage(destination: string, phase: string) {
  return async function PlaceholderPage({
    searchParams,
  }: {
    readonly searchParams?: Promise<PlaceholderQuery>;
  }) {
    const query = searchParams === undefined ? undefined : await searchParams;
    return <ConsolePlaceholder destination={destination} phase={phase} query={query} />;
  };
}

/** A documented child destination reachable FROM this one (e.g. Collections, under Products). */
export type PlaceholderLink = { readonly label: string; readonly route: string };

export function ConsolePlaceholder({
  destination,
  phase,
  query,
  links,
}: {
  readonly destination: string;
  readonly phase: string;
  readonly query?: PlaceholderQuery | undefined;
  readonly links?: readonly PlaceholderLink[] | undefined;
}) {
  const echoed = echoParams(query);
  // "Orders · view: to-pack" — the destination, then each param it was handed, in order.
  const heading = echoed.length === 0 ? destination : `${destination} · ${echoed.join(' · ')}`;

  return (
    <section className="console-placeholder">
      <h1 className="console-placeholder__title">{heading}</h1>
      <p className="console-placeholder__line">This is coming in the next phase.</p>
      <p className="console-placeholder__meta">Arriving in phase {phase}.</p>
      {links !== undefined && links.length > 0 && (
        // A documented child (PAGE-ADM-10 Collections) is reachable FROM its parent — the honest
        // place for it on a phone, where the parent sits in the bottom bar and has no rail children.
        <nav className="console-placeholder__children" aria-label={`Within ${destination}`}>
          {links.map((link) => (
            <Link key={link.route} className="console-placeholder__child" href={link.route}>
              {link.label}
            </Link>
          ))}
        </nav>
      )}
      <Link className="console-placeholder__back" href={CONSOLE_ROOT_PATH}>
        Back to Today
      </Link>
    </section>
  );
}
