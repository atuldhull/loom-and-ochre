import { redis } from '@repo/adapter-upstash/client';
import { z } from 'zod';

/**
 * lib/sitemap/state-store — where the `date + contentHash` idempotency key and the previous
 * URL fingerprints live between invocations (phase 15c §2.3 step 2).
 *
 * The revalidate seam runs in a serverless function, so "the last time we ran" cannot be a
 * module variable: two invocations are two processes. Upstash Redis is the fast path and it is
 * exactly the right durability for this — **Postgres remains the system of record and NOTHING
 * HERE IS A SYSTEM OF RECORD FOR ANYTHING** (_context §3). Everything in this store is
 * derivable from Postgres and Sanity in one read; losing it costs one skipped IndexNow ping,
 * never a byte of truth.
 *
 * A dead cache therefore DEGRADES and never fails the request (canon §13.9): `read` reports
 * and returns `null`, `write` reports and returns. The consequence of a `null` read is spelled
 * out in `revalidate.ts` — we record a baseline and submit nothing, because "we do not know
 * what changed" must never be silently upgraded to "everything changed".
 */

/** The one Redis key. Singular by design: there is one sitemap and one last run. */
const STATE_KEY = 'sitemap:last-run';

/**
 * The previous run's state.
 *
 * `key` is `YYYY-MM-DD:{sha256-of-the-serialised-bytes}` — the §20.7 `JOB-08` idempotency key,
 * "date + a content hash". `urls` is `loc → lastmod` (the empty string for a URL that carries
 * no `<lastmod>`), which is what makes "the URLs that actually changed" answerable without
 * re-reading yesterday's XML.
 */
export type SitemapRunState = {
  readonly key: string;
  readonly urls: Readonly<Record<string, string>>;
};

/** Zod at the trust boundary (canon §6 rule 12) — a cache is data we did not write this run. */
const runStateSchema = z.object({
  key: z.string().min(1),
  urls: z.record(z.string(), z.string()),
});

/** The seam the handler depends on, so a test can drive it without a Redis. */
export interface SitemapStateStore {
  read(): Promise<SitemapRunState | null>;
  write(state: SitemapRunState): Promise<void>;
}

/**
 * Phase 49 re-points these at Sentry without touching a call site — the same seam as
 * `lib/observability.ts`. A degraded sitemap ping is a P3, never an incident (SM-8).
 */
function reportStateStoreDegraded(operation: 'read' | 'write', error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error);
  console.warn(`SITEMAP_STATE_DEGRADED operation=${operation} detail=${detail}`);
}

export const redisSitemapStateStore: SitemapStateStore = {
  async read(): Promise<SitemapRunState | null> {
    let raw: string | null;
    try {
      raw = await redis.get(STATE_KEY);
    } catch (error) {
      // Redis unconfigured or unreachable. Degrade: no previous state, so no diff.
      reportStateStoreDegraded('read', error);
      return null;
    }
    if (raw === null) return null;
    try {
      return runStateSchema.parse(JSON.parse(raw));
    } catch (error) {
      // A corrupt or older-shaped value is treated as absent, never as a crash.
      reportStateStoreDegraded('read', error);
      return null;
    }
  },

  async write(state: SitemapRunState): Promise<void> {
    try {
      await redis.set(STATE_KEY, JSON.stringify(state));
    } catch (error) {
      reportStateStoreDegraded('write', error);
    }
  },
};

/** An in-memory store — the shape a test drives, and never used by production code. */
export function createInMemorySitemapStateStore(
  initial: SitemapRunState | null = null,
): SitemapStateStore & { current: SitemapRunState | null } {
  const store = {
    current: initial,
    read(): Promise<SitemapRunState | null> {
      return Promise.resolve(store.current);
    },
    write(state: SitemapRunState): Promise<void> {
      store.current = state;
      return Promise.resolve();
    },
  };
  return store;
}
