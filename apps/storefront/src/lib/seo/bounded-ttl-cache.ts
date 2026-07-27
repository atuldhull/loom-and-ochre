/**
 * A bounded, TTL'd, in-process cache — phase 15d §2.3 item 4, constraint 4.
 *
 * WHY THIS EXISTS AT ALL, AND WHY IT CACHES MISSES. The proxy runs a database query in front of
 * every crawlable path. A cache that only stored HITS would turn `GET /random-string-{n}` into
 * an unbounded stream of Postgres queries from an unauthenticated client — a free denial of
 * service, delivered by a `for` loop. So the ABSENCE of a row is cached exactly as hard as its
 * presence, and the map is bounded so the same loop cannot instead eat the process's memory.
 *
 * Eviction is least-recently-USED, which a JavaScript `Map` gives for free: it iterates in
 * insertion order, so re-inserting a key on every read moves it to the back and the oldest live
 * key is always `keys().next()`. Boring on purpose (_context §10).
 *
 * IN-PROCESS, DELIBERATELY: this is a 60-second smoothing layer over a read that is already
 * cheap and already indexed, not a system of record. Postgres remains the truth; a cold process
 * is correct, merely slower, and `not-found.tsx` re-reads Postgres directly as the backstop
 * (canon §13.9). Nothing here may ever cache an authorisation decision.
 */

export type BoundedTtlCacheOptions<V> = {
  /** Loads a value on a miss. Its rejection is NOT cached — an outage must not become a 60s lie. */
  readonly load: (key: string) => Promise<V>;
  readonly ttlMs: number;
  readonly maxEntries: number;
  /** Injected so a test can move time without sleeping. */
  readonly now?: () => number;
};

export type BoundedTtlCache<V> = {
  get(key: string): Promise<V>;
  /**
   * Is there a LIVE (unexpired) entry for this key right now? Asked BEFORE `get`, so the caller
   * can tell "I am about to read Postgres" from "I am about to answer from a possibly stale
   * map" — which is what decides whether the canon §13.9 backstop has anything left to do.
   * It never loads, never touches the LRU order and never lies about an expired entry.
   */
  has(key: string): boolean;
  /** Entries currently held, expired-but-unevicted included. For the bound assertions. */
  size(): number;
  clear(): void;
};

type Entry<V> = { readonly value: V; readonly expiresAt: number };

export function createBoundedTtlCache<V>(options: BoundedTtlCacheOptions<V>): BoundedTtlCache<V> {
  const now = options.now ?? Date.now;
  const entries = new Map<string, Entry<V>>();

  // Two concurrent requests for the same cold key must issue ONE query, not two: the in-flight
  // promise is shared until it settles. This is what keeps AC 10's "100 distinct paths, at most
  // 100 queries" true under Playwright's parallel workers.
  const inFlight = new Map<string, Promise<V>>();

  function remember(key: string, value: V): void {
    entries.delete(key);
    entries.set(key, { value, expiresAt: now() + options.ttlMs });
    while (entries.size > options.maxEntries) {
      const oldest = entries.keys().next();
      if (oldest.done === true) break;
      entries.delete(oldest.value);
    }
  }

  return {
    async get(key: string): Promise<V> {
      const hit = entries.get(key);
      if (hit !== undefined) {
        if (hit.expiresAt > now()) {
          // Touch: re-insert so this key is now the most recently used.
          entries.delete(key);
          entries.set(key, hit);
          return hit.value;
        }
        entries.delete(key);
      }

      const pending = inFlight.get(key);
      if (pending !== undefined) return pending;

      const promise = options
        .load(key)
        .then((value) => {
          remember(key, value);
          return value;
        })
        .finally(() => {
          inFlight.delete(key);
        });
      inFlight.set(key, promise);
      return promise;
    },
    has(key: string): boolean {
      const hit = entries.get(key);
      return hit !== undefined && hit.expiresAt > now();
    },
    size(): number {
      return entries.size;
    },
    clear(): void {
      entries.clear();
      inFlight.clear();
    },
  };
}
