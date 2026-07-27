import { DomainError } from '../errors';

import type { CounterStore, HashPort } from './ports';

/**
 * core/spam/rate-limit — the pure windowing and decision logic for the contact/enquiry limit
 * (phase 14e §2C).
 *
 * THE NUMBERS ARE §19.11.1's, NOT FLOW-12's (flagged to the Lead PM in the 14e report):
 *   - PRD §19.11.1 "Contact / enquiry form": **3 / IP / hour · 5 / email / day**.
 *   - FLOW-12's happy-path sketch says "3 enquiries / email / hour, 10 / IP / hour".
 *   §19.11.1 is the NAMED AUTHORITY for limits (it is the per-endpoint limit table and the
 *   place §19.11's rules are stated), so its numbers win and FLOW-12's sketch is treated as a
 *   narrative approximation. The lower ceiling is also the safer of the two to be wrong about:
 *   a refusal is honest, recoverable and carries a `Retry-After`.
 *
 * KEYED BY IP **AND** EMAIL, NEVER IP ALONE — §19.11.1's own reason, verbatim: "a whole Indian
 * office or a mobile carrier NAT shares one".
 *
 * FAIL-CLOSED (§19.11.1's rule for writes, and constraint 6): Redis down ⇒ the Postgres
 * counter; both down ⇒ a named refusal. There is no branch in this file that returns "allowed"
 * because a counter was unreachable. (`adapters/upstash/rate-limit.ts` is the OTHER limiter —
 * phase 12C's webhook limiter — and it fails OPEN by decision. They are deliberately separate:
 * a read-path cache miss and a write-path spam gate want opposite failure modes.)
 *
 * PII: the email NEVER leaves this module in plaintext. The bucket key and every log record
 * carry `sha256(lowercased, trimmed email)` — so neither Redis, nor Postgres, nor the log, nor
 * Sentry ever holds an address (constraint 5).
 */

export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;

/** The action these buckets belong to. `enquiry.create` is 14f's action name (`domain.verb`). */
export const ENQUIRY_ACTION = 'enquiry.create';

export type RateLimitWindow = { readonly limit: number; readonly windowMs: number };

/** §19.11.1, "Contact / enquiry form". Constants, not `Setting` rows: NN-07 governs tunables an
 * OWNER might change, and an abuse ceiling is not one — Aarti must never be asked to tune it. */
export const ENQUIRY_IP_WINDOW: RateLimitWindow = { limit: 3, windowMs: HOUR_MS };
export const ENQUIRY_EMAIL_WINDOW: RateLimitWindow = { limit: 5, windowMs: DAY_MS };

/**
 * THE BUCKET EVERY UNIDENTIFIED VISITOR SHARES, and the window that keeps it from becoming an
 * outage (phase 14f AC 5).
 *
 * When `TRUSTED_PROXY` is `'none'` — no proxy in front of us, so no forwarding header is
 * believable — `clientIpFrom` returns nothing and EVERY visitor collapses into this one bucket.
 * Applying `ENQUIRY_IP_WINDOW` to it would mean the third submission of the hour locks the
 * contact form for the entire internet. That is a site-wide availability failure and it is
 * strictly WORSE than the spam it prevents: a visitor who cannot reach the studio is a lost
 * customer, and Aarti would have no way to tell that from a quiet week.
 *
 * So the shared bucket is bounded, not tight. **60 per hour**, chosen from the numbers either
 * side of it rather than picked out of the air:
 *
 *   - it is 12× `ENQUIRY_EMAIL_WINDOW.limit`, and that is the load-bearing ratio. The email
 *     window (5/address/day) is an IP-INDEPENDENT defence, so ONE visitor can contribute at
 *     most 5 submissions to this bucket in a whole day however they behave. 5 out of 60 leaves
 *     55 for everybody else: **one visitor cannot lock anyone else out.** The assertion is
 *     `ENQUIRY_SHARED_IP_WINDOW.limit > ENQUIRY_EMAIL_WINDOW.limit` by a wide margin, and it is
 *     tested, because if a future edit ever inverts it the outage comes straight back.
 *   - it still BOUNDS an anonymous flood at 60/hour rather than the unbounded firehose the
 *     14f defect allowed, and every one of those 60 must still carry a valid signed form token,
 *     wait out the 1.5 s floor and clear the rotating honeypot (14e's non-IP defences, which do
 *     all the real work in this mode).
 *   - a single studio's contact form does not receive 60 genuine enquiries in an hour, so a
 *     real visitor never meets this ceiling.
 *
 * This is NOT a licence to deploy on `'none'`. It is the blast radius of doing so by accident,
 * and `RateLimiterDeps.reportSharedBucket` makes that accident LOUD.
 */
export const ENQUIRY_SHARED_IP_WINDOW: RateLimitWindow = { limit: 60, windowMs: HOUR_MS };

/**
 * The address stored for a visitor no trusted proxy vouched for. It lives HERE, in the domain,
 * rather than in the app's request-context module, because the limiter is the thing that has to
 * RECOGNISE it in order to pick the right window — a caller that had to remember to say
 * "this one is the shared one" is a caller that will one day forget.
 */
export const UNKNOWN_IP = 'unknown';

/** Identified visitors get §19.11.1's tight window; the one shared bucket gets the wide one. */
export function ipWindowFor(ip: string): RateLimitWindow {
  return ip === UNKNOWN_IP ? ENQUIRY_SHARED_IP_WINDOW : ENQUIRY_IP_WINDOW;
}

/** `SHARED_IP` is distinct from `IP` so a breach in the degraded mode is legible in the log. */
export type RateLimitScope = 'IP' | 'SHARED_IP' | 'EMAIL';

/** `A@b.com` and `a@b.com ` are ONE bucket (§2C). Trim first, then lowercase. */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/** The only form of the address that is ever stored, keyed on, or logged (constraint 5). */
export function emailFingerprint(hash: HashPort, raw: string): string {
  return hash.sha256Hex(normalizeEmail(raw));
}

/** The fixed window's start instant, so every caller inside it shares one counter. */
export function windowStartMs(nowMs: number, windowMs: number): number {
  return Math.floor(nowMs / windowMs) * windowMs;
}

/** Whole seconds until the window rolls — the value the 429's `Retry-After` carries. */
export function retryAfterSeconds(nowMs: number, startMs: number, windowMs: number): number {
  return Math.max(1, Math.ceil((startMs + windowMs - nowMs) / 1000));
}

export function ipBucketKey(action: string, ip: string): string {
  return `spam:${action}:ip:${ip}`;
}

export function emailBucketKey(action: string, fingerprint: string): string {
  return `spam:${action}:email:${fingerprint}`;
}

/** The limit tripped. Carries everything 14f needs for an HTTP 429 + `Retry-After`. */
export class RateLimitExceededError extends DomainError {
  readonly scope: RateLimitScope;
  readonly limit: number;
  readonly count: number;
  readonly retryAfterSeconds: number;

  constructor(scope: RateLimitScope, limit: number, count: number, retryAfter: number) {
    super(
      'RATE_LIMITED',
      `Rate limit exceeded on ${scope}: ${count} of ${limit} permitted; retry after ${retryAfter}s`,
    );
    this.scope = scope;
    this.limit = limit;
    this.count = count;
    this.retryAfterSeconds = retryAfter;
  }
}

/** BOTH tiers are unreachable. The write is REFUSED — never waved through (constraint 6). */
export class RateLimiterUnavailableError extends DomainError {
  constructor(detail: string) {
    super('RATE_LIMITER_UNAVAILABLE', `The rate limiter is unavailable: ${detail}`);
  }
}

/**
 * An `AuditLog`-SHAPED breach record (§2C). It is shaped, not written: `AuditLog.entityId` is
 * `uuid NOT NULL` and a REFUSED enquiry has no entity — there is no `EnquiryMessage` id to
 * point at, and inventing one would be a lie in an append-only ledger. So the breach is
 * REPORTED (Sentry seam) in the ledger's shape, and phase 38 — which owns the enquiry inbox —
 * decides whether refusals get their own row. Flagged in the 14e report.
 *
 * What it carries: the IP and the SHA-256 of the lowercased email. What it must NEVER carry:
 * the plaintext address, the message body, the name, or the topic (constraint 5).
 */
export type RateLimitBreachAudit = {
  readonly actorType: 'SYSTEM';
  readonly mode: 'STOREFRONT';
  readonly entityType: 'EnquiryMessage';
  readonly action: string;
  readonly at: string;
  readonly ip: string;
  readonly afterJson: {
    readonly outcome: 'RATE_LIMITED';
    readonly scope: RateLimitScope;
    readonly emailSha256: string;
    readonly limit: number;
    readonly count: number;
    readonly retryAfterSeconds: number;
  };
};

export type RateLimitAllowance = {
  readonly ipCount: number;
  readonly emailCount: number;
  /** Which tier answered — `"upstash"` normally, `"postgres"` when Redis was down. */
  readonly tier: string;
};

export type RateLimiterDeps = {
  readonly hash: HashPort;
  /** Upstash Redis: the fast path. */
  readonly primary: CounterStore;
  /** Postgres: the system of record, and the fallback the write path falls back TO. */
  readonly fallback: CounterStore;
  /** Sentry + the `AuditLog`-shaped line (§2C). Must not throw. */
  readonly reportBreach: (record: RateLimitBreachAudit) => void;
  /** Redis was unreachable and the Postgres counter took over. Must not throw. */
  readonly reportDegraded?: ((detail: string) => void) | undefined;
  /**
   * THE MISCONFIGURATION ALARM (phase 14f AC 5). Fired the FIRST time this limiter keys a
   * request on the shared `UNKNOWN_IP` bucket, and never again for the life of the instance —
   * once per process, so it reports a topology fact without becoming a per-request log flood.
   *
   * On a local machine this is expected and correct: there is no proxy, `'none'` is the honest
   * answer, and the line is informational. On a DEPLOYED environment it means `TRUSTED_PROXY`
   * does not match the proxy that is really in front of us, per-visitor limiting is not
   * happening, and somebody needs to fix the deployment contract. The point of firing it at all
   * is that a real deployment must not be able to sit SILENTLY in the degraded mode — which is
   * exactly how the 14f defect survived. Must not throw.
   */
  readonly reportSharedBucket?: ((detail: string) => void) | undefined;
};

export interface RateLimiter {
  /**
   * Throws `RateLimitExceededError` on a breach and `RateLimiterUnavailableError` when both
   * tiers are down. Resolves — with the counts — only when the write is genuinely permitted.
   */
  check(input: {
    readonly ip: string;
    readonly email: string;
    readonly now: Date;
  }): Promise<RateLimitAllowance>;
}

export function createRateLimiter(deps: RateLimiterDeps): RateLimiter {
  /** The alarm above is a ONE-SHOT per instance, and this flag is the whole mechanism. */
  let sharedBucketReported = false;

  /**
   * One bucket, two tiers. A tier that THROWS is down; a tier that answers is authoritative.
   * When Redis dies mid-window the Postgres window starts from zero — the limit is still
   * enforced, from a fresh window, which is strictly tighter than waving the write through.
   */
  async function increment(
    bucketKey: string,
    startMs: number,
    windowMs: number,
  ): Promise<{ count: number; tier: string }> {
    try {
      return {
        count: await deps.primary.increment(bucketKey, startMs, windowMs),
        tier: deps.primary.name,
      };
    } catch (primaryError) {
      const detail = primaryError instanceof Error ? primaryError.message : String(primaryError);
      deps.reportDegraded?.(
        `${deps.primary.name} unavailable (${detail}); falling back to ${deps.fallback.name}`,
      );
    }
    try {
      return {
        count: await deps.fallback.increment(bucketKey, startMs, windowMs),
        tier: deps.fallback.name,
      };
    } catch (fallbackError) {
      const detail = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
      // Both down. REFUSE. There is no third branch, and there must never be one.
      throw new RateLimiterUnavailableError(
        `${deps.primary.name} and ${deps.fallback.name} both failed: ${detail}`,
      );
    }
  }

  return {
    async check({ ip, email, now }) {
      const nowMs = now.getTime();
      const fingerprint = emailFingerprint(deps.hash, email);

      // WHICH WINDOW. An identified visitor gets §19.11.1's tight 3/hour. The one bucket every
      // UNIDENTIFIED visitor shares gets the wide one, or a single stranger would lock the
      // contact form for the whole site — see `ENQUIRY_SHARED_IP_WINDOW`.
      const shared = ip === UNKNOWN_IP;
      const ipWindow = ipWindowFor(ip);
      if (shared && !sharedBucketReported) {
        sharedBucketReported = true;
        deps.reportSharedBucket?.(
          `no trusted proxy resolved a client address; every visitor shares the "${UNKNOWN_IP}" ` +
            `bucket at ${String(ENQUIRY_SHARED_IP_WINDOW.limit)}/hour instead of ` +
            `${String(ENQUIRY_IP_WINDOW.limit)}/hour per visitor. Expected locally; on a ` +
            `deployed environment TRUSTED_PROXY does not match the proxy in front of us.`,
        );
      }

      // IP first. If the IP bucket is already spent we refuse WITHOUT touching the email
      // bucket — otherwise one abuser behind a shared NAT would burn a stranger's daily
      // allowance for them (§19.11.1's whole reason for keying on both).
      const ipStart = windowStartMs(nowMs, ipWindow.windowMs);
      const ipResult = await increment(ipBucketKey(ENQUIRY_ACTION, ip), ipStart, ipWindow.windowMs);
      if (ipResult.count > ipWindow.limit) {
        throw refuse(
          shared ? 'SHARED_IP' : 'IP',
          ipWindow,
          ipResult.count,
          nowMs,
          ipStart,
          ip,
          fingerprint,
        );
      }

      const emailStart = windowStartMs(nowMs, ENQUIRY_EMAIL_WINDOW.windowMs);
      const emailResult = await increment(
        emailBucketKey(ENQUIRY_ACTION, fingerprint),
        emailStart,
        ENQUIRY_EMAIL_WINDOW.windowMs,
      );
      if (emailResult.count > ENQUIRY_EMAIL_WINDOW.limit) {
        throw refuse(
          'EMAIL',
          ENQUIRY_EMAIL_WINDOW,
          emailResult.count,
          nowMs,
          emailStart,
          ip,
          fingerprint,
        );
      }

      return { ipCount: ipResult.count, emailCount: emailResult.count, tier: emailResult.tier };
    },
  };

  function refuse(
    scope: RateLimitScope,
    window: RateLimitWindow,
    count: number,
    nowMs: number,
    startMs: number,
    ip: string,
    fingerprint: string,
  ): RateLimitExceededError {
    const retryAfter = retryAfterSeconds(nowMs, startMs, window.windowMs);
    deps.reportBreach({
      actorType: 'SYSTEM',
      mode: 'STOREFRONT',
      entityType: 'EnquiryMessage',
      action: `${ENQUIRY_ACTION}.rateLimited`,
      at: new Date(nowMs).toISOString(),
      ip,
      afterJson: {
        outcome: 'RATE_LIMITED',
        scope,
        emailSha256: fingerprint,
        limit: window.limit,
        count,
        retryAfterSeconds: retryAfter,
      },
    });
    return new RateLimitExceededError(scope, window.limit, count, retryAfter);
  }
}
