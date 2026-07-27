/**
 * WHO IS ASKING — the only two facts the admin door records about a request (phase 30e).
 *
 * THE ATTACK THIS FILE EXISTS TO STOP is the storefront's, restated for this origin: every
 * forwarding header is a string the CLIENT typed. A sign-in limiter keyed on a header anybody
 * can set is not a limiter — a prober sends `1.2.3.1`, then `1.2.3.2`, and every attempt lands
 * in a fresh bucket. See `apps/storefront/src/actions/_request-context.ts`, whose reasoning this
 * file repeats deliberately rather than importing: that module is bound to `@repo/env`, and the
 * console must never need the storefront's secrets to boot (phase 30a §1.1 E).
 *
 * **ONE trusted header, and it is not configurable here.** The storefront reads a `TRUSTED_PROXY`
 * env value; phase 30e is forbidden to add an env var (§3), so the console names the locked host
 * instead. Vercel is that host (`_context.md` §3) and the platform OVERWRITES
 * `x-vercel-forwarded-for` on every request, so it is authoritative there and forgeable nowhere
 * else. **`x-forwarded-for` and `x-real-ip` are never read, in any deployment.** If this origin
 * ever moves off Vercel, this constant is the one line to change — and until someone changes it
 * deliberately, an unrecognised deployment simply has no client address, which is the safe
 * answer rather than a guessed one.
 */

/** The one forwarding header this origin believes. See the note above before adding a second. */
export const TRUSTED_FORWARDED_FOR_HEADER = 'x-vercel-forwarded-for';

/**
 * The bucket every unidentified request shares. Locally there is no proxy and every request
 * lands here, which is correct: on a laptop there is one human. In production the header is
 * always present, so this bucket holds only requests that reached us without passing the
 * platform's edge at all.
 */
export const UNKNOWN_ADMIN_CLIENT = 'unknown';

/**
 * The platform's coarse geo header (phase 31b §2.1). It is DISPLAY DATA for `SEC-230`'s device
 * list — "Bengaluru, Tuesday" is something Aarti can recognise as herself, and `49.44.x.x` is
 * not — and **it is never used in a decision**: the new-device rule reads the IP prefix, never
 * the city. `null` when the header is absent; **we never derive a location ourselves, and never
 * anything finer than a city.**
 */
export const TRUSTED_CITY_HEADER = 'x-vercel-ip-city';

export type RequestIdentity = {
  /** Never empty — `UNKNOWN_ADMIN_CLIENT` stands in, so the limiter always has a key. */
  readonly ip: string;
  readonly userAgent: string | null;
  /** `null` whenever the host supplied no geo header. Honestly blank, never a guess. */
  readonly city: string | null;
};

/** The leftmost entry of a possibly-comma-separated header, or `null` when there is none. */
function leftmostEntry(headerValue: string): string | null {
  for (const part of headerValue.split(',')) {
    const entry = part.trim();
    if (entry !== '') return entry;
  }
  return null;
}

/** Pure, so the trust boundary is testable without a request. `null` = nobody vouched. */
export function clientIpFrom(read: (name: string) => string | null): string | null {
  const value = read(TRUSTED_FORWARDED_FOR_HEADER);
  if (value === null) return null;
  return leftmostEntry(value);
}

/**
 * Reads a plain `Request`, never `next/headers`, so both route handlers stay callable from a
 * spec with an ordinary `Request` and nothing on this path depends on Next's request scope.
 */
export function requestIdentity(request: Request): RequestIdentity {
  const read = (name: string) => request.headers.get(name);
  const city = read(TRUSTED_CITY_HEADER);
  return {
    ip: clientIpFrom(read) ?? UNKNOWN_ADMIN_CLIENT,
    userAgent: request.headers.get('user-agent'),
    // An empty header value is no city at all, not a city called "".
    city: city === null || city.trim() === '' ? null : city.trim(),
  };
}
