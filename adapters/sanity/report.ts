import 'server-only';

/**
 * adapters/sanity/report — the content-outage reporting seam (phase 12B §2.3, canon §13.9).
 *
 * A content read that fails, times out, or returns an invalid/boundary-violating document is
 * reported ONCE PER KEY PER 5 MINUTES — a Sanity outage must not become a torrent of
 * identical Sentry events, one per request. Sentry itself is phase 49's (no `@sentry/*`
 * package exists yet), so, exactly like `apps/storefront/src/lib/observability.ts`, the event
 * is one structured `console.error` line today; phase 49 re-points THIS function at
 * `Sentry.captureMessage` without touching a call site.
 */

const THROTTLE_MS = 5 * 60_000;

/** Last emit time per key. Module-global on purpose — the throttle spans requests. */
const lastEmittedAt = new Map<string, number>();

export function reportContentOutage(key: string, error: unknown): void {
  const now = Date.now();
  const previous = lastEmittedAt.get(key);
  if (previous !== undefined && now - previous < THROTTLE_MS) return;
  lastEmittedAt.set(key, now);

  const detail = error instanceof Error ? error.message : String(error);
  // The Sentry seam (phase 49 re-points this). One line per key per 5 minutes.
  console.error(`CONTENT_OUTAGE key=${key} error=${detail}`);
}

/**
 * Test-only: clears the throttle map so a spec starting a fresh 5-minute window does not
 * inherit another spec's emit timestamps. Never called by production code.
 */
export function resetContentOutageThrottle(): void {
  lastEmittedAt.clear();
}
