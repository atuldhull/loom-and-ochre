import 'server-only';

import { env } from '@repo/env';
import { createClient, type SanityClient } from '@sanity/client';

/**
 * adapters/sanity/client — the ONE Sanity read client (phase 12B §2.2, canon §3).
 *
 * canon §3: the vendor's name (Sanity) appears under adapters/ and nowhere else. Nothing
 * outside `adapters/sanity/` may import `@sanity/client` or hold a GROQ string — now or ever
 * (§3 "No second fetch path").
 *
 * - `perspective: 'published'` — we read PUBLISHED content only. There is therefore NO read
 *   token (§2.2): a published-perspective read over the CDN needs none, and an unused secret
 *   name is an invitation to paste a value.
 * - `useCdn: true` — the fast, cached edge. Freshness is the webhook's job (12C), not a live
 *   uncached read's.
 * - Every read carries a 2 s `AbortSignal` timeout: a slow origin must DEGRADE (last-good),
 *   never hang the request (FR-CMS-006).
 *
 * Until a real project exists, `SANITY_PROJECT_ID` stays on its honest UNCONFIGURED default,
 * so a read resolves to a host that answers nothing and `withLastGood` degrades. That is the
 * correct current state, not a defect (the phase's hard rules).
 */

export const SANITY_READ_TIMEOUT_MS = 2000;

export const sanityClient: SanityClient = createClient({
  projectId: env.SANITY_PROJECT_ID,
  dataset: env.SANITY_DATASET,
  apiVersion: env.SANITY_API_VERSION,
  useCdn: true,
  perspective: 'published',
});

/**
 * Run one GROQ query with the shared 2 s timeout. Throws on transport failure, timeout or a
 * non-200 — the caller (`withLastGood`) turns any throw into a DEGRADED result. The query
 * strings live in `queries.ts`; no GROQ literal appears anywhere else.
 */
export async function sanityFetch<T>(
  query: string,
  params: Record<string, unknown> = {},
): Promise<T> {
  return sanityClient.fetch<T>(query, params, {
    signal: AbortSignal.timeout(SANITY_READ_TIMEOUT_MS),
  });
}
