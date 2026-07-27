import type { CounterStore } from '@repo/core';

/**
 * apps/console/src/server/rate-limit — the admin sign-in limiter, and IT FAILS CLOSED
 * (phase 30b §2.3; PRD §24.5.6 `SEC-235` … `SEC-238`).
 *
 * THE ONE RULE THIS FILE EXISTS TO ENFORCE: **there is exactly one `return 'ALLOW'`, and it is
 * reachable only from a successfully read count.** No `catch` in this file returns `'ALLOW'`.
 * Redis down, Postgres down, both down, a store that answers with nonsense — every one of those
 * is a `'DENY'`. An admin door that opens because a cache fell over is not a door.
 *
 * ORDER: Upstash Redis (the fast path, with a short timeout) → the Postgres
 * `AdminSignInAttempt` counter (the system of record, `_context.md` §3) → `'DENY'`.
 *
 * IT RETURNS A VERDICT AND NOTHING ELSE. It does not build a response, does not know what a 404
 * is, and never produces a 429, a `Retry-After` or a count: a 429 tells a prober the door is
 * real (`SEC-236`). Phase 30e turns a `'DENY'` into `genericAdminNotFound()`.
 *
 * NOTHING CALLS THIS YET. Its caller is phase 30e's OIDC start and callback. It is written and
 * tested before it has a caller on purpose — that is how the auth path is supposed to be built.
 */

export type AdminLimitBucket =
  | 'START_PER_IP'
  | 'START_PER_SUB'
  | 'REJECTED_COMPLETION_PER_IP'
  | 'ASSERTION_PER_ACCOUNT'
  | 'RECOVERY_PER_ACCOUNT'
  | 'RECOVERY_LOCK_PER_ACCOUNT'
  // Phase 32e §2.3 — the two write-path velocity limits, checked in `defineAction` step 7.
  | 'DELETION_PER_ACTOR'
  | 'MUTATION_PER_SESSION'
  // Phase 33b — the READ-path limit, checked in `defineQuery`. `previewPriceChange` mints a
  // signed intent token on every call; an unbounded token-minting oracle is a gift.
  | 'PREVIEW_PER_SESSION';

export type AdminLimitWindow = { readonly limit: number; readonly windowMs: number };

/** `SEC-ADM-04`'s three answers for the recovery path. See `checkRecoveryRedemption`. */
export type RecoveryLimitVerdict = 'ALLOW' | 'JUST_LOCKED' | 'LOCKED';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/**
 * `SEC-235` §24.5.6's numbers, not `SEC-ADM-04`'s (phase 30b §1.1 D — the PRD is internally
 * inconsistent here; `SEC-235` is the later, detailed table and carries the explicit
 * "[ASSUMPTION — tuned in month one]"). Constants, never `Setting` rows: NN-07 governs tunables
 * an OWNER might change, and an abuse ceiling on her own front door is not one.
 */
export const ADMIN_LIMITS: Readonly<Record<AdminLimitBucket, AdminLimitWindow>> = Object.freeze({
  /** 5 sign-in starts / 15 min / IP — checked on the start route, keyed on the client IP. */
  START_PER_IP: { limit: 5, windowMs: 15 * MINUTE_MS },
  /** 10 / hour / Google `sub` — checked on the callback, once the `sub` is verified. */
  START_PER_SUB: { limit: 10, windowMs: HOUR_MS },
  /** 3 non-allowlisted completions / hour / IP — incremented on the callback's DENY only. */
  REJECTED_COMPLETION_PER_IP: { limit: 3, windowMs: HOUR_MS },
  /**
   * `SEC-ADM-04`, verbatim and unamended: **5 passkey assertions / 5 min / account** (phase 31c
   * §2.2). It is keyed on the `AdminUserId`, not on the IP, because the thing being protected is
   * one account's second factor and an attacker who has her cookie can change networks freely.
   *
   * Unlike the three buckets above, `SEC-235`'s table says nothing about this one, so
   * `SEC-ADM-04`'s number stands unchallenged and there is no inconsistency to resolve.
   */
  ASSERTION_PER_ACCOUNT: { limit: 5, windowMs: 5 * MINUTE_MS },
  /**
   * `SEC-ADM-04`, phase 31d §2.1: **3 recovery-code attempts / hour / account.**
   *
   * **THE PRD DISAGREES WITH ITSELF HERE and the phase file rules on it**: §24.5.2(b) says
   * "three wrong codes in 15 minutes", `SEC-ADM-04` says three per hour. `SEC-ADM-04` is
   * implemented; the discrepancy is reported, not resolved.
   *
   * Keyed on the ACCOUNT for the same reason `ASSERTION_PER_ACCOUNT` is: the thing being
   * protected is one owner's last way in, and an attacker holding her Google session can change
   * networks freely.
   */
  RECOVERY_PER_ACCOUNT: { limit: 3, windowMs: HOUR_MS },
  /**
   * `SEC-ADM-04`'s **"then a 24 h lock on the recovery path"**, and it is a SECOND BUCKET rather
   * than a flag for the same reason the cool-down is a projection: a stored lock is a second
   * source of truth that something then has to clear.
   *
   * Every redemption attempt increments both buckets; the daily one carries the same ceiling, so
   * the fourth attempt inside a 24 h window trips it and every attempt after it is refused for
   * the remainder of that window. Like every other bucket here the window is FIXED and
   * calendar-aligned, so "24 hours" means "until this window ends" — the same approximation
   * `assertionLimitResetAt` already states out loud, and the same one the copy quotes.
   */
  RECOVERY_LOCK_PER_ACCOUNT: { limit: 3, windowMs: DAY_MS },
  /**
   * Phase 32e §2.3 — **5 deletions / hour / actor, HARD** (`§24.4.9`). Keyed on the acting
   * `AdminUserId`. A deletion is any action whose capability is `catalogue.delete` /
   * `media.delete` — the kernel derives that from the `ActionDefinition`, never a hard-coded id
   * list, so a deletion action added in a later phase is limited with no edit here. Fails closed
   * (`SEC-238`): Redis down ⇒ the Postgres counter; both down ⇒ deny.
   */
  DELETION_PER_ACTOR: { limit: 5, windowMs: HOUR_MS },
  /**
   * Phase 32e §2.3 — **30 mutations / minute / session, SOFT.** Keyed on the session id. Not a
   * block: the over-limit call is refused `VELOCITY_SOFT_LIMIT` and continues once a fresh
   * step-up is provided (the kernel wires this in a later 32e increment; the bucket is defined
   * here alongside its sibling).
   */
  MUTATION_PER_SESSION: { limit: 30, windowMs: MINUTE_MS },
  /**
   * Phase 33b — **30 price previews / minute / session.** Keyed on the session id, like its
   * mutation sibling. `previewPriceChange` runs the guard and mints a 5-minute single-use intent
   * token; the limit stops a stolen cookie (or a runaway client) from minting tokens without
   * bound. Fails closed, like every bucket here.
   */
  PREVIEW_PER_SESSION: { limit: 30, windowMs: MINUTE_MS },
});

/**
 * When the current `ASSERTION_PER_ACCOUNT` window ends — the instant behind `/signin`'s
 * *"Too many attempts. Try again after 14:20."* It is arithmetic over the fixed window, so the
 * copy states a time that is actually true rather than a comforting guess.
 */
export function assertionLimitResetAt(nowMs: number): Date {
  const window = ADMIN_LIMITS.ASSERTION_PER_ACCOUNT;
  return new Date(windowStartMs(nowMs, window.windowMs) + window.windowMs);
}

/**
 * When the current `RECOVERY_LOCK_PER_ACCOUNT` window ends — the instant behind `/signin`'s
 * *"Too many recovery codes. Try again after …"*. Fixed-window arithmetic, exactly as
 * `assertionLimitResetAt` is, so the copy states a time that is actually true.
 */
export function recoveryLockResetAt(nowMs: number): Date {
  const window = ADMIN_LIMITS.RECOVERY_LOCK_PER_ACCOUNT;
  return new Date(windowStartMs(nowMs, window.windowMs) + window.windowMs);
}

/**
 * The `FAILED_ADMIN_LOGIN_BURST` counter (`SEC-239`). A COUNTER AND NOTHING ELSE in this phase:
 * no `AlertEvent` row, no email, no alert pipeline — phase 33 owns the alert that reads it, and
 * inventing half of that pipeline here would be inventing phase 33's decisions. Phase 30e calls
 * this on every denial. It shares the burst window with the rejected-completion bucket so the
 * two numbers can be read against each other.
 */
export const FAILED_ADMIN_LOGIN_BURST_WINDOW_MS = HOUR_MS;

/**
 * The burst counter's own namespace. It is NOT one of the three limit buckets — nothing is
 * denied on it — so it carries `SEC-239`'s own name rather than borrowing a bucket's, which is
 * what phase 33 will have to look for when it reads the number.
 */
export const FAILED_ADMIN_LOGIN_BURST_NAME = 'FAILED_ADMIN_LOGIN_BURST';

/**
 * Phase 31b §2.1: `SEC-232`'s drift alert is "rate-limited to one per session per hour", and the
 * phase file says to use phase 30's limiter rather than write a second one. This is that limiter
 * — the same two tiers, the same window arithmetic, the same key namespace — with its own name,
 * so the number cannot be confused with a sign-in count. **Nothing is DENIED on it**: it decides
 * whether an `AlertEvent` row is written, never whether a request proceeds.
 */
export const SESSION_DRIFT_ALERT_NAME = 'SESSION_DRIFT_ALERT';
export const SESSION_DRIFT_ALERT_WINDOW_MS = HOUR_MS;

/** `admin:signin:<bucket>:<ip, Google sub or session id>` — never an email, never a token. */
export function adminBucketKey(
  bucket: AdminLimitBucket | typeof FAILED_ADMIN_LOGIN_BURST_NAME | typeof SESSION_DRIFT_ALERT_NAME,
  key: string,
): string {
  return `admin:signin:${bucket}:${key}`;
}

/** The fixed window's start instant: floor the clock to the window size. Boring beats clever. */
export function windowStartMs(nowMs: number, windowMs: number): number {
  return Math.floor(nowMs / windowMs) * windowMs;
}

export type AdminCounterStores = {
  /** Upstash Redis — the fast path. */
  readonly primary: CounterStore;
  /** Postgres — the system of record, and what the fast path falls back TO. */
  readonly fallback: CounterStore;
  /** The clock, injectable so a spec can cross a window boundary without sleeping. */
  readonly now?: (() => number) | undefined;
};

/**
 * Increment one bucket across the two tiers and return the count, or `null` when BOTH tiers
 * failed. `null` is the only "we do not know" this file can produce, and every caller turns it
 * into `'DENY'`.
 */
async function incrementAcrossTiers(
  stores: AdminCounterStores,
  bucketKey: string,
  startMs: number,
  windowMs: number,
): Promise<number | null> {
  try {
    return await stores.primary.increment(bucketKey, startMs, windowMs);
  } catch {
    // Redis is down. Say nothing to the caller and fall through to Postgres — a cache outage is
    // not an authorisation decision. (Phase 33 owns the operational alert for this.)
  }
  try {
    return await stores.fallback.increment(bucketKey, startMs, windowMs);
  } catch {
    // Both tiers are down. There is no third branch, and there must never be one.
    return null;
  }
}

/**
 * The limiter, over injected stores. `checkAdminSignInLimit` below is this function bound to the
 * real ones; specs bind it to fakes so that "Redis down", "Postgres down" and "both down" are
 * ordinary test cases rather than an outage someone has to stage.
 */
export function createAdminSignInLimiter(stores: AdminCounterStores) {
  const clock = stores.now ?? Date.now;

  return {
    async check(bucket: AdminLimitBucket, key: string): Promise<'ALLOW' | 'DENY'> {
      const window = ADMIN_LIMITS[bucket];
      const startMs = windowStartMs(clock(), window.windowMs);
      const count = await incrementAcrossTiers(
        stores,
        adminBucketKey(bucket, key),
        startMs,
        window.windowMs,
      );

      // Both tiers unreachable (`SEC-238`).
      if (count === null) return 'DENY';
      // A store that answered with something that is not a usable count is a broken store, and a
      // broken store is not permission.
      if (!Number.isFinite(count)) return 'DENY';
      if (count > window.limit) return 'DENY';

      // THE ONLY `ALLOW` IN THIS FILE, and it is reachable only from a count we actually read.
      return 'ALLOW';
    },

    /**
     * `FAILED_ADMIN_LOGIN_BURST` (`SEC-239`) — a counter, and nothing else in this phase. It
     * returns the burst count, or `null` when both tiers are down; it raises no alert and never
     * throws, because a denial must not be able to fail on the way out. Phase 33 turns this
     * number into the owner alert.
     */
    async recordFailedAdminLoginBurst(key: string): Promise<number | null> {
      const startMs = windowStartMs(clock(), FAILED_ADMIN_LOGIN_BURST_WINDOW_MS);
      return incrementAcrossTiers(
        stores,
        adminBucketKey(FAILED_ADMIN_LOGIN_BURST_NAME, key),
        startMs,
        FAILED_ADMIN_LOGIN_BURST_WINDOW_MS,
      );
    },

    /**
     * `SEC-ADM-04`'s recovery bucket (phase 31d §2.1, AC-3). It increments BOTH buckets on every
     * attempt and reports one of three answers:
     *
     *   - `'ALLOW'`      — inside both ceilings.
     *   - `'JUST_LOCKED'` — this attempt is the one that tripped the lock. The caller writes the
     *     `AlertEvent` once, here and nowhere else, so a 24 h lock does not put a row in Aarti's
     *     queue for every attempt an attacker makes afterwards.
     *   - `'LOCKED'`     — already locked, or a tier that could not answer. **Fail closed**: the
     *     recovery path is the last way into the shop, and a limiter that cannot count is not
     *     permission to keep guessing.
     */
    async checkRecoveryRedemption(adminUserId: string): Promise<RecoveryLimitVerdict> {
      const hourly = ADMIN_LIMITS.RECOVERY_PER_ACCOUNT;
      const daily = ADMIN_LIMITS.RECOVERY_LOCK_PER_ACCOUNT;
      const nowMs = clock();

      const hourlyCount = await incrementAcrossTiers(
        stores,
        adminBucketKey('RECOVERY_PER_ACCOUNT', adminUserId),
        windowStartMs(nowMs, hourly.windowMs),
        hourly.windowMs,
      );
      const dailyCount = await incrementAcrossTiers(
        stores,
        adminBucketKey('RECOVERY_LOCK_PER_ACCOUNT', adminUserId),
        windowStartMs(nowMs, daily.windowMs),
        daily.windowMs,
      );

      if (hourlyCount === null || !Number.isFinite(hourlyCount)) return 'LOCKED';
      if (dailyCount === null || !Number.isFinite(dailyCount)) return 'LOCKED';

      if (hourlyCount <= hourly.limit && dailyCount <= daily.limit) return 'ALLOW';
      // The trip is the attempt that first exceeds the ceiling — exactly one attempt can see
      // `limit + 1`, so exactly one alert row is ever written per window.
      return dailyCount === daily.limit + 1 ? 'JUST_LOCKED' : 'LOCKED';
    },

    /**
     * `SEC-232`'s one-alert-per-session-per-hour ceiling. Returns `true` only for the FIRST
     * drift in the window — and, when both tiers are down, `false`: an alert we cannot count is
     * an alert we do not write, because the failure mode of guessing wrong here is Aarti's inbox
     * filling with the same message every thirty seconds until she stops reading it.
     */
    async shouldWriteSessionDriftAlert(sessionId: string): Promise<boolean> {
      const startMs = windowStartMs(clock(), SESSION_DRIFT_ALERT_WINDOW_MS);
      const count = await incrementAcrossTiers(
        stores,
        adminBucketKey(SESSION_DRIFT_ALERT_NAME, sessionId),
        startMs,
        SESSION_DRIFT_ALERT_WINDOW_MS,
      );
      return count === 1;
    },
  };
}

/**
 * The real stores live in `./rate-limit-stores.ts` and are imported LAZILY: that module opens a
 * database pool and an Upstash client at import time, and this module must stay importable by a
 * unit test that has neither. The promise is cached, so one process opens one set of stores.
 */
let realLimiter: ReturnType<typeof createAdminSignInLimiter> | null = null;

async function realStores(): Promise<ReturnType<typeof createAdminSignInLimiter>> {
  if (realLimiter === null) {
    const { adminCounterStores } = await import('./rate-limit-stores');
    realLimiter = createAdminSignInLimiter(adminCounterStores);
  }
  return realLimiter;
}

/** The signature phase 30e calls. `'ALLOW'` or `'DENY'` — no count, no `Retry-After`, no 429. */
export async function checkAdminSignInLimit(
  bucket: AdminLimitBucket,
  key: string,
): Promise<'ALLOW' | 'DENY'> {
  let limiter: ReturnType<typeof createAdminSignInLimiter>;
  try {
    limiter = await realStores();
  } catch {
    // We could not even build the stores (a missing env value, an unreachable database URL).
    // That is not permission either.
    return 'DENY';
  }
  return limiter.check(bucket, key);
}

/** `FAILED_ADMIN_LOGIN_BURST` on the real stores. See the note on the method above. */
export async function recordFailedAdminLoginBurst(key: string): Promise<number | null> {
  try {
    const limiter = await realStores();
    return await limiter.recordFailedAdminLoginBurst(key);
  } catch {
    return null;
  }
}

/**
 * `SEC-ADM-04`'s recovery bucket on the real stores. It **fails closed**: a limiter we could not
 * even build is `'LOCKED'`, never `'ALLOW'` (`SEC-238`).
 */
export async function checkRecoveryRedemptionLimit(
  adminUserId: string,
): Promise<RecoveryLimitVerdict> {
  let limiter: ReturnType<typeof createAdminSignInLimiter>;
  try {
    limiter = await realStores();
  } catch {
    return 'LOCKED';
  }
  return limiter.checkRecoveryRedemption(adminUserId);
}

/** `SEC-232`'s drift-alert ceiling on the real stores. Never throws; `false` means "do not write". */
export async function shouldWriteSessionDriftAlert(sessionId: string): Promise<boolean> {
  try {
    const limiter = await realStores();
    return await limiter.shouldWriteSessionDriftAlert(sessionId);
  } catch {
    return false;
  }
}
