import { ConsoleNotFoundView } from '../ui/system-views';

/**
 * The ROOT not-found boundary. Next renders it for `notFound()` thrown anywhere that has no nearer
 * boundary — INCLUDING the `(console)` layout's gate, whose no-session branch `notFound()`s here
 * (SEC-236). Phase 34a points it at `ConsoleNotFoundView`: deliberately GENERIC — no brand, no
 * wordmark — so it confirms nothing to a stranger, while still meeting PAGE-ADM-30's shape (one
 * `<h1>`, first-person copy, a link back to Today).
 *
 * **Truly unknown top-level URLs never reach this.** They are served the frozen opaque 404 by
 * `app/[...unmatched]/route.ts`, which wins over any rendered page. The residual nuance — a
 * rendered page is not byte-identical to that frozen `Response`, and its timing is not floored —
 * is the accepted cost of moving `/` from a route handler to a real shell (phase 34a §2.1).
 */
export default function NotFound() {
  return <ConsoleNotFoundView />;
}
