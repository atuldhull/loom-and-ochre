import { isSafeRedirectPath } from '@repo/core';
import { catalogRepository } from '@repo/db/repositories/catalog';
import { settingsRepository } from '@repo/db/repositories/settings';
import { CATEGORY_TREE, categoryHref, Container, Footer, Header, Link, SkipLink } from '@repo/ui';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { permanentRedirect } from 'next/navigation';

import {
  REDIRECT_LOOKUP_FRESH,
  REDIRECT_LOOKUP_HEADER,
  REQUESTED_PATH_HEADER,
} from '../lib/seo/redirect-contract';
import { reportRedirectBackstopFailed } from '../lib/observability';

/**
 * 404 — PAGE-060, §5.1.57. **This file is at the app root, not inside the `(storefront)` group.**
 *
 * Next only renders the ROOT `not-found.tsx` for an unmatched URL. A `not-found.tsx` inside a route
 * group would never be reached by `/wp-admin` — which is the entire point of FR-BRD-003. So this
 * page composes the shell itself, because it does not get the group layout.
 *
 * **The vagueness of the copy is a security requirement, not a style choice (SEC-030).** This page
 * is the single, uniform response to every path that must not reveal its own existence: `/admin`,
 * `/wp-admin`, `/console`, `/.env`, a draft Product's slug, another Customer's order number. Copy
 * that explained *why* a path was missing would be an information leak. Next 404s an unmatched
 * route by default, and **any special-casing we wrote would itself be the leak** — so `proxy.ts`
 * (15a/15c/15d) makes exactly two path-shaped decisions and neither of them is about existence:
 * the canonicalisation 301 and the `Redirect` 301. A DRAFT slug and a slug nobody ever used both
 * arrive here, byte-identically. **A soft-deleted Product does NOT (RD-6, phase 15d): it is a 410
 * with its own page, because the studio is deliberately asserting that the address is dead.**
 *
 * A sold Product is NEVER a 404 (canon §5.2) — it stays live as `SOLD_ARCHIVED`. If a customer is
 * seeing this page for something they bought, that is a bug.
 *
 * Deferred and flagged: §5.1.57's `SearchCombobox` (no search until phase 11), its "Recently added"
 * grid (no DB until phase 3), its "the one-of-one collection" link (no slug is defined anywhere and
 * inventing one is forbidden — phase 13) and its "Track your order" link (no guest-tracking route
 * exists at v1 — phase 28).
 */
export async function generateMetadata(): Promise<Metadata> {
  // 34g / NN-07: the shop name is a `Setting`, read live here (never the deleted env var).
  return {
    title: `That page isn't here — ${await settingsRepository.brandName()}`,
    robots: { index: false, follow: true },
  };
}

/**
 * THE REDIRECT BACKSTOP (canon §13.9; phase 15d §2.4).
 *
 * The proxy serves the 301 from a 60-second in-process cache. This is what answers when that
 * cache is cold, bypassed, or belongs to a process that has just started: a direct read of
 * Postgres, on the request that was about to 404 anyway, so a redirect the owner wrote is never
 * lost to an empty map.
 *
 * It issues a **308**, because `permanentRedirect()` is the only redirect a React Server
 * Component can throw and Next emits 308 for it. That is acceptable HERE and only here: it is
 * the backstop, not the primary path — the 301 RD-1 requires comes from the proxy, which
 * answers first whenever it can. Making this a 301 would mean moving the whole lookup back into
 * a route handler and losing the rendered 404 body.
 *
 * A failure NEVER 500s the 404 page: a dead database must not turn a missing page into an
 * error page.
 */
async function backstopRedirect(): Promise<void> {
  const requestHeaders = await headers();
  const requestedPath = requestHeaders.get(REQUESTED_PATH_HEADER);
  // No header means the proxy did not see this request (its `matcher` excludes `/_next/*`,
  // `/api/*` and every path with a file extension), so there is nothing to look up.
  if (requestedPath === null || !isSafeRedirectPath(requestedPath)) return;

  // AND NOTHING TO ADD when the proxy has just read Postgres for this exact path and found no
  // live `Redirect` (see `REDIRECT_LOOKUP_HEADER`). Without this line every 404 costs an
  // uncached query — measured, 2 per request — which hands an unauthenticated client the same
  // free denial of service the proxy's negative cache exists to prevent, and makes §5 AC 10's
  // "a repeat inside 60 s issues zero queries" false on the wire. The backstop still runs for
  // the cases it was written for: a STALE cached miss, a lookup that threw, a request the
  // proxy never saw.
  if (requestHeaders.get(REDIRECT_LOOKUP_HEADER) === REDIRECT_LOOKUP_FRESH) return;

  let toPath: string | null = null;
  try {
    // Straight to Postgres — deliberately NOT through the proxy's cache. The whole point of a
    // backstop is that it does not share the failure mode it is backing up.
    const row = await catalogRepository.getRedirectByFromPath(requestedPath);
    toPath = row === null ? null : row.toPath;
  } catch (error) {
    reportRedirectBackstopFailed(requestedPath, error);
    return;
  }

  // The shape is re-checked because a row can reach the table through a migration or a hand-run
  // INSERT that never met `createRedirect`'s Zod schema; `//evil.example` is protocol-relative
  // and would make this an open redirect.
  if (toPath !== null && isSafeRedirectPath(toPath) && toPath !== requestedPath) {
    permanentRedirect(toPath);
  }
}

export default async function NotFound() {
  await backstopRedirect();
  const brandName = await settingsRepository.brandName();
  return (
    <>
      <SkipLink />
      <Header brandName={brandName} logoSrc="/brand/logo-mark.png" />
      <main id="main" tabIndex={-1}>
        <Container width="prose" className="py-16">
          {/* PRD §5.1.57 — locked copy, verbatim, including the straight apostrophe. This is not a
              typographic preference: the words are locked, so the string is reproduced exactly as the
              PRD writes it. Curling the apostrophe is a silent edit to locked copy. */}
          <h1 className="font-display text-display-l">That page isn&apos;t here.</h1>
          <p className="mt-4 text-body-l text-ink-secondary">
            It may have moved, or it may never have existed.
          </p>

          <nav className="mt-12" aria-label="Where to go next">
            <ul className="flex flex-col gap-3">
              <li>
                <Link href="/shop" variant="inline">
                  Browse the shop
                </Link>
              </li>
              {CATEGORY_TREE.map((l1) => (
                <li key={l1.slug}>
                  <Link href={categoryHref(l1)} variant="inline">
                    {l1.label}
                  </Link>
                </li>
              ))}
              {/* RELEASE-PLAN deviation D1: the recovery path from a 404 must not itself 404.
                  `Request a commission` → `/commissions` (M4) is removed; `Write to the studio`
                  reaches a real human on the contact page. */}
              <li>
                <Link href="/pages/contact" variant="inline">
                  Write to the studio
                </Link>
              </li>
            </ul>
          </nav>
        </Container>
      </main>
      <Footer brandName={brandName} />
    </>
  );
}
