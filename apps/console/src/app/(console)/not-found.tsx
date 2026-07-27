import { ConsoleNotFoundView } from '../../ui/system-views';

/**
 * The `(console)` not-found boundary. Next renders it when `notFound()` is called inside the
 * group — including from the gate for a no-session caller (SEC-236). It is deliberately GENERIC
 * (see `ConsoleNotFoundView`): no brand, no wordmark, so it confirms nothing to a stranger.
 *
 * Truly unknown top-level URLs never reach this — they are served the frozen opaque 404 by
 * `app/[...unmatched]/route.ts`, which still wins over any rendered page.
 */
export default function ConsoleNotFound() {
  return <ConsoleNotFoundView />;
}
