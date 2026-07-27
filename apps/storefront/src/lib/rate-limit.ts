import 'server-only';

import { nodeCryptoHash } from '@repo/adapter-local/node-crypto';
import { upstashCounterStore } from '@repo/adapter-upstash/counter';
import {
  emailFingerprint,
  RateLimitExceededError,
  RateLimiterUnavailableError,
  retryAfterSeconds,
  UNKNOWN_IP,
  windowStartMs,
  WRITE_LIMITS,
  type Bucket,
  type CounterStore,
  type HashPort,
  type RateLimiter,
  type WriteEndpoint,
} from '@repo/core';
import { rateLimitCounterStore } from '@repo/db/repositories/rate-limit-counter';

import { reportRateLimitAlert, reportRateLimiterDegraded } from './observability';

/**
 * lib/rate-limit — `enforce()`, THE ONE generalised write-path rate-limit guard (phase 49B §2.2).
 *
 * It is the generalisation of `apps/console/src/server/rate-limit.ts`'s `checkAdminSignInLimit`
 * (Redis → Postgres counter → DENY) and `core/spam`'s enquiry limiter, driven by the pure
 * `WRITE_LIMITS` table so a number can only ever be edited in ONE place. It is NOT a fork of
 * either — it reuses their `CounterStore` port, their two real stores, and their error taxonomy
 * (`RateLimitExceededError` / `RateLimiterUnavailableError`), so there is exactly one of each.
 *
 * THE LADDER, and there is no third rung (constraint §3, PRD §19.11):
 *   1. **Upstash Redis** (the fast path — `adapters/upstash/counter`).
 *   2. On a Redis error, the **Postgres counter** (`RateLimitCounter`, an atomic
 *      `INSERT … ON CONFLICT … DO UPDATE count = count + 1 RETURNING count`).
 *   3. If BOTH are unreachable, **DENY every write** — `RateLimiterUnavailableError`. Reads fail
 *      OPEN and never call this. Writes fail closed. There is no branch here that returns "allowed"
 *      because a counter could not be reached.
 *
 * A breach throws `RateLimitExceededError` (code `RATE_LIMITED`) carrying the `Retry-After` the
 * caller puts on the 429, beside the verbatim line "Too many tries. Give it a minute."
 * (`rate-limit-message.ts`). **No Turnstile rung** — §19.11.1's "on breach" challenges are skipped
 * and we go straight to the block (phase 49B §1.1 #1); `WRITE_LIMITS`'s `Breach` has no challenge
 * field to configure, so there is nothing here to skip except the numbers, which we never do.
 *
 * ALERTS. Auth, coupon-enumeration, order-lookup and payment-intent bursts write an owner alert
 * (`onBreach.alerts`, SEC-23). In M1 NONE of those endpoints has a live route — `CONTACT` and
 * `CSP_REPORT` both carry `alerts: false` — so the alert seam is present and tested but dormant on
 * every live route. It intentionally does NOT reach the console `AlertEvent` writer: that path is
 * admin-origin `server-only` code the public bundle must never import (SEC-201), and `AlertEvent.type`
 * is a closed enum with no member for these bursts yet (the same canon gap `observability.ts` flags
 * for the checkout CSP P1). The seam reports; binding it to a real `AlertEvent` is the owning
 * origin's job when the M2 endpoint is built.
 *
 * CONTACT delegates to `core/spam`'s richer limiter (see `delegate` below): that limiter already
 * enforces §19.11.1's contact numbers AND the phase-14f shared-`UNKNOWN_IP` availability bucket and
 * the email-fingerprint PII rule, none of which the generic path models. `WRITE_LIMITS.CONTACT`
 * carries the identical numbers (asserted in `tests/core/rate-limit/policy.test.ts`), so the table
 * stays the single source of truth even for the delegated endpoint.
 */

/** The keys a caller supplies, one per `BucketScope` the endpoint's buckets reference. */
export type EnforceKeys = {
  readonly IP?: string;
  readonly EMAIL?: string;
  readonly SESSION?: string;
  readonly CART?: string;
  readonly ORDER?: string;
};

export type EnforceDeps = {
  /** Upstash — the fast path. */
  readonly primary: CounterStore;
  /** Postgres — the system of record, and what the fast path falls back TO. */
  readonly fallback: CounterStore;
  /** For hashing an `EMAIL` key: an address never becomes a bucket key in plaintext (constraint 5). */
  readonly hash: HashPort;
  readonly now: () => Date;
  /** Redis was unreachable and Postgres took over. Must not throw. */
  readonly reportDegraded: (detail: string) => void;
  /** An owner-alerting breach (`onBreach.alerts`). Must not throw. Dormant on every M1 live route. */
  readonly onAlert: (endpoint: WriteEndpoint, detail: string) => void;
  /**
   * The richer limiter an endpoint delegates to when one exists (CONTACT → `core/spam`). When set,
   * `enforce` hands the whole decision to it and adds no second count. It throws the SAME error
   * types, so the caller's handling is identical either way.
   */
  readonly delegate?: RateLimiter | undefined;
};

export const defaultEnforceDeps: EnforceDeps = {
  primary: upstashCounterStore,
  fallback: rateLimitCounterStore,
  hash: nodeCryptoHash,
  now: () => new Date(),
  reportDegraded: reportRateLimiterDegraded,
  onAlert: reportRateLimitAlert,
};

/** `rl:<endpoint>:<scope>:<identity>`. An `EMAIL` identity is a SHA-256, never the address. */
function bucketKeyFor(
  endpoint: WriteEndpoint,
  bucket: Bucket,
  keys: EnforceKeys,
  hash: HashPort,
): string {
  const raw = keys[bucket.by];
  if (raw === undefined || raw === '') {
    // A programming error, not a runtime one: an endpoint declared a bucket whose key the caller
    // did not supply. Fail LOUD (and closed — this throws before any allow) rather than silently
    // key everyone into one bucket.
    throw new Error(`enforce(${endpoint}): no '${bucket.by}' key supplied for a bucket that needs one`);
  }
  const identity = bucket.by === 'EMAIL' ? emailFingerprint(hash, raw) : raw;
  return `rl:${endpoint}:${bucket.by}:${identity}`;
}

/**
 * One bucket, two tiers. A tier that THROWS is down; a tier that answers is authoritative. Both
 * down ⇒ `RateLimiterUnavailableError` — the DENY. Identical shape to `core/spam`'s `increment`
 * and `checkAdminSignInLimit`'s `incrementAcrossTiers`, by design: one pattern, reused.
 */
async function incrementAcrossTiers(
  deps: EnforceDeps,
  bucketKey: string,
  startMs: number,
  windowMs: number,
): Promise<number> {
  try {
    return await deps.primary.increment(bucketKey, startMs, windowMs);
  } catch (primaryError) {
    const detail = primaryError instanceof Error ? primaryError.message : String(primaryError);
    deps.reportDegraded(`${deps.primary.name} unavailable (${detail}); falling back to ${deps.fallback.name}`);
  }
  try {
    return await deps.fallback.increment(bucketKey, startMs, windowMs);
  } catch (fallbackError) {
    const detail = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
    // Both down. REFUSE. There is no third branch, and there must never be one (§19.11).
    throw new RateLimiterUnavailableError(
      `${deps.primary.name} and ${deps.fallback.name} both failed: ${detail}`,
    );
  }
}

/**
 * Guard one write. Resolves when it is permitted; throws `RateLimitExceededError` (429 +
 * `Retry-After`) on a breach and `RateLimiterUnavailableError` (DENY) when both tiers are down.
 *
 * `overrides` is the test/production seam — a spec injects fake stores, a fixed clock, or a
 * `delegate`. Production callers pass nothing and get `defaultEnforceDeps`.
 */
export async function enforce(
  endpoint: WriteEndpoint,
  keys: EnforceKeys,
  overrides: Partial<EnforceDeps> = {},
): Promise<void> {
  const deps: EnforceDeps = { ...defaultEnforceDeps, ...overrides };
  const now = deps.now();

  // CONTACT (and any future endpoint with a richer home) is enforced by its own limiter, delegated
  // here so the action's body reaches exactly ONE guard — `enforce()` — and the coverage lint can
  // see it. The delegate throws the SAME error taxonomy.
  if (deps.delegate !== undefined) {
    await deps.delegate.check({ ip: keys.IP ?? UNKNOWN_IP, email: keys.EMAIL ?? '', now });
    return;
  }

  const policy = WRITE_LIMITS[endpoint];
  const nowMs = now.getTime();

  for (const bucket of policy.buckets) {
    const windowMs = bucket.windowSeconds * 1000;
    const startMs = windowStartMs(nowMs, windowMs);
    const count = await incrementAcrossTiers(deps, bucketKeyFor(endpoint, bucket, keys, deps.hash), startMs, windowMs);

    if (count > bucket.limit) {
      const retryAfter = retryAfterSeconds(nowMs, startMs, windowMs);
      if (policy.onBreach.alerts) {
        deps.onAlert(endpoint, `bucket=${bucket.by} count=${count} limit=${bucket.limit}`);
      }
      // The scope carried on the error is one of `core/spam`'s three; `SESSION`/`CART`/`ORDER`
      // report as `IP` for wire compatibility with the existing error shape — the endpoint name is
      // where the real precision lives, and it never leaks an address, coupon or order (§4, §5).
      const scope = bucket.by === 'EMAIL' ? 'EMAIL' : 'IP';
      throw new RateLimitExceededError(scope, bucket.limit, count, retryAfter);
    }
  }
}
