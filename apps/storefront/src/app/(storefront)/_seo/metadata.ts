import { resolveIndexation, robotsToString, type RouteState } from '@repo/core';
import type { Metadata } from 'next';

import { env } from '../../../env';

/**
 * `buildRouteMetadata` — the ONE way a storefront route gets its `rel=canonical` and its robots
 * directive (phase 15a §2.2; PRD §17.2.2 CN-1, §17.3).
 *
 * It merges `alternates.canonical` + `robots` into whatever the route's own `generateMetadata`
 * already returns. It touches nothing else — titles, descriptions, OG tags and JSON-LD belong
 * to their own phases (§17.12/§17.13, phases 15b+).
 *
 * The site URL is read HERE, once, from the boot-parsed env (canon §8, Env vars) and passed
 * into the pure classifier, which is why the classifier itself stays framework-free and can be
 * unit-tested for routes that do not exist yet.
 */
export function buildRouteMetadata(
  pathname: string,
  params?: URLSearchParams,
  base?: Metadata,
  state?: RouteState,
): Metadata {
  const { canonical, robots } = resolveIndexation({
    siteUrl: env.NEXT_PUBLIC_SITE_URL,
    pathname,
    params,
    state,
  });
  return {
    ...base,
    robots: robotsToString(robots),
    alternates: { ...base?.alternates, canonical },
  };
}

/**
 * The App Router hands `searchParams` as a record of `string | string[] | undefined`. This is
 * the one place it becomes the `URLSearchParams` the classifier reads, so no route re-implements
 * the flattening. A repeated param keeps every value, in order — the classifier only ever asks
 * which treatments are present.
 */
export function toSearchParams(
  raw: Readonly<Record<string, string | string[] | undefined>>,
): URLSearchParams {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(raw)) {
    if (typeof value === 'string') params.append(name, value);
    else if (Array.isArray(value)) for (const item of value) params.append(name, item);
  }
  return params;
}
