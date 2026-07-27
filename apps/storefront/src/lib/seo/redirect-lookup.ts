import { isSafeRedirectPath, MAX_REDIRECT_HOPS } from '@repo/core';
import { catalogRepository } from '@repo/db/repositories/catalog';
import { redirectReadRepository, type PdpRouteState } from '@repo/db/repositories/redirect';

import {
  reportRedirectChainEscaped,
  reportRedirectCycle,
  reportUnsafeRedirectTarget,
} from '../observability';

import { createBoundedTtlCache, type BoundedTtlCache } from './bounded-ttl-cache';

/**
 * The proxy's READ side of `Redirect` (phase 15d §2.3 items 4 and 5).
 *
 * Two questions, two bounded caches, one policy:
 *
 *  1. "Does this path have a live `Redirect`, and where does it finally land?"
 *  2. "Is `/products/{slug}` a soft-deleted Product (RD-6, a 410) or a sold one (RD-5, never
 *     redirected)?"
 *
 * THE WRITE PATH COLLAPSES CHAINS (RD-2), so the honest expected hop count is ONE. The walk
 * below exists for the row somebody forced in with raw SQL: at most `MAX_REDIRECT_HOPS`, then
 * serve the terminus and REPORT IT AS A BUG — SEO-18 makes a chain a build failure, so finding
 * one at runtime is a defect that must be visible, not silently absorbed. A cycle serves the
 * FIRST target once and reports. Never an infinite loop, never a 500.
 *
 * Nothing here reads a session, a cookie or a role. The proxy redirects and decorates; it is
 * never an authorisation layer (CVE-2025-29927, _context §6 rule 3).
 */

/** 60 seconds — §2.3 item 4. Long enough to absorb a crawl burst, short enough that Aarti's */
/** change is live before she has finished reading the confirmation. */
export const REDIRECT_CACHE_TTL_MS = 60_000;

/** ~1,000 entries — §2.3 item 4. The bound is the whole defence; see `bounded-ttl-cache.ts`. */
export const REDIRECT_CACHE_MAX_ENTRIES = 1_000;

/** `/products/{slug}` and nothing else. One segment, no query, no fragment. */
export const PDP_PATH_PATTERN = /^\/products\/([^/]+)$/;

/** One stored hop, or `null` for "no live `Redirect` answers this path" — the cached miss. */
export type RedirectHop = { readonly toPath: string; readonly statusCode: number } | null;

export type ResolvedRedirect = {
  readonly toPath: string;
  readonly statusCode: number;
  /** How many stored rows were traversed. 1 is the only healthy value (RD-2). */
  readonly hops: number;
};

export type RedirectResolverDeps = {
  readonly loadRedirect: (fromPath: string) => Promise<RedirectHop>;
  readonly loadPdpRouteState: (slug: string) => Promise<PdpRouteState | null>;
  readonly ttlMs?: number;
  readonly maxEntries?: number;
  readonly now?: () => number;
};

export type RedirectResolver = {
  /** The final target for `fromPath`, or `null` if nothing live answers it. */
  resolve(fromPath: string): Promise<ResolvedRedirect | null>;
  /**
   * Would the NEXT `resolve(fromPath)` be answered from the map rather than from Postgres?
   * Asked before `resolve`, it is how the proxy tells `not-found.tsx` whether its "no redirect
   * here" is a fresh reading of the database or a cached one (see `REDIRECT_LOOKUP_HEADER`).
   */
  isCached(fromPath: string): boolean;
  /** RD-5 / RD-6: what kind of PDP is this, if any? `null` means no Product ever had the slug. */
  pdpRouteState(slug: string): Promise<PdpRouteState | null>;
  /** Entry counts, for the bound assertions (AC 10). */
  sizes(): { readonly redirects: number; readonly pdps: number };
  clear(): void;
};

export function createRedirectResolver(deps: RedirectResolverDeps): RedirectResolver {
  const ttlMs = deps.ttlMs ?? REDIRECT_CACHE_TTL_MS;
  const maxEntries = deps.maxEntries ?? REDIRECT_CACHE_MAX_ENTRIES;

  const redirects: BoundedTtlCache<RedirectHop> = createBoundedTtlCache({
    load: deps.loadRedirect,
    ttlMs,
    maxEntries,
    ...(deps.now === undefined ? {} : { now: deps.now }),
  });

  const pdps: BoundedTtlCache<PdpRouteState | null> = createBoundedTtlCache({
    load: deps.loadPdpRouteState,
    ttlMs,
    maxEntries,
    ...(deps.now === undefined ? {} : { now: deps.now }),
  });

  return {
    async resolve(fromPath: string): Promise<ResolvedRedirect | null> {
      const first = await redirects.get(fromPath);
      if (first === null) return null;

      // The status of the FIRST row is the status we serve: it is the one the owner wrote, and
      // RD-1 makes it a 301. The rows a chain walk passes through are already a defect.
      const statusCode = first.statusCode;

      const seen = new Set<string>([fromPath]);
      let terminus = first.toPath;
      let hops = 1;
      let cyclic = false;

      seen.add(first.toPath);
      let cursor: RedirectHop = first;

      while (hops < MAX_REDIRECT_HOPS) {
        const nextHop: RedirectHop = await redirects.get(cursor.toPath);
        if (nextHop === null) break;
        if (seen.has(nextHop.toPath)) {
          cyclic = true;
          break;
        }
        seen.add(nextHop.toPath);
        terminus = nextHop.toPath;
        cursor = nextHop;
        hops += 1;
      }

      // A CYCLE serves the FIRST target, once, and reports (§2.3 item 4). There is no
      // non-looping answer to a genuine cycle — whatever we serve, the next request enters it
      // again — so we do the one thing that is both bounded here and honest in the log: one
      // hop, one Sentry line, and a defect somebody has to go and delete.
      if (cyclic) terminus = first.toPath;

      // A row can reach the table through a migration or a hand-run INSERT that never met the
      // Zod schema, so the shape is checked again HERE. `//evil.example` is protocol-relative
      // and resolves to another origin — we refuse to be the open redirect (§2.1).
      if (!isSafeRedirectPath(terminus)) {
        reportUnsafeRedirectTarget(fromPath, terminus);
        return null;
      }

      if (cyclic) reportRedirectCycle(fromPath, terminus);
      else if (hops > 1) reportRedirectChainEscaped(fromPath, terminus, hops);

      return { toPath: terminus, statusCode, hops };
    },

    isCached(fromPath: string): boolean {
      return redirects.has(fromPath);
    },

    async pdpRouteState(slug: string): Promise<PdpRouteState | null> {
      return pdps.get(slug);
    },

    sizes() {
      return { redirects: redirects.size(), pdps: pdps.size() };
    },

    clear() {
      redirects.clear();
      pdps.clear();
    },
  };
}

/**
 * The process-wide instance the proxy uses. `getRedirectByFromPath` already filters
 * `deletedAt IS NULL` (phase 4, DM-04) — serving a soft-deleted redirect would be a 301 the
 * owner believes she revoked (§2.3 item 4).
 */
export const redirectResolver: RedirectResolver = createRedirectResolver({
  loadRedirect: async (fromPath) => {
    const row = await catalogRepository.getRedirectByFromPath(fromPath);
    return row === null ? null : { toPath: row.toPath, statusCode: row.statusCode };
  },
  loadPdpRouteState: (slug) => redirectReadRepository.getPdpRouteState(slug),
});
