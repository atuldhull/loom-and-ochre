import 'server-only';

/**
 * adapters/upstash/rest — the Upstash Redis REST client as a FACTORY, taking its credentials as
 * an argument instead of reading them from an env module (phase 30b §2.3).
 *
 * canon §3: the vendor's name (Upstash) appears under `adapters/` and nowhere else. This file is
 * the only place the REST protocol is spoken; `client.ts` is the storefront's env-bound default
 * instance built on top of it, and the console builds its own from `apps/console/src/env.ts`.
 *
 * WHY A FACTORY EXISTS AT ALL: there are now TWO deployables with TWO independent env parses
 * (phase 30a §1.1 E). `client.ts` imports `@repo/env`, which requires storefront-only secrets
 * (`FORM_HONEYPOT_PEPPER`, `REVALIDATE_SECRET`); the admin console must never require those to
 * boot. So the protocol lives here, credential-free, and each deployable supplies its own.
 *
 * No `@upstash/redis` SDK — one `fetch` per command keeps the surface (and the bundle) small,
 * and every call is server-only.
 */

/** Redis is unreachable or unconfigured. Every caller decides for itself what that means. */
export class RedisUnavailableError extends Error {
  readonly code = 'REDIS_UNAVAILABLE';
  constructor(detail?: string) {
    super(detail ? `Redis unavailable: ${detail}` : 'Redis unavailable');
    this.name = 'RedisUnavailableError';
  }
}

/** The small Redis surface this repository uses. Every method throws on any failure. */
export interface RedisClient {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  del(key: string): Promise<void>;
  incr(key: string): Promise<number>;
  pexpire(key: string, ttlMs: number): Promise<void>;
  /**
   * Atomic set-if-absent with a TTL (`SET key value NX EX ttl`). Returns `true` when THIS call
   * created the key, `false` when it already existed — the single-use primitive behind phase 33b's
   * intent-token nonce burn. Like every method here it THROWS when Redis is unreachable; the burn's
   * caller turns that throw into a DENY (fail closed).
   */
  setNx(key: string, value: string, ttlSeconds: number): Promise<boolean>;
}

export type RedisClientConfig = {
  readonly restUrl: string;
  readonly restToken: string;
  /**
   * How long a single command may take. The storefront's content path uses 2 s (it must never
   * out-wait the Sanity origin); the admin sign-in limiter uses a much shorter one, because a
   * slow cache there costs a human being their sign-in latency (phase 30b §2.3).
   */
  readonly timeoutMs: number;
};

/**
 * False on the honest UNCONFIGURED default — every command then throws, immediately, without a
 * network round trip, and the caller degrades or denies according to its own posture.
 */
export function isRedisConfigured(config: Pick<RedisClientConfig, 'restUrl' | 'restToken'>) {
  return (
    config.restUrl !== 'unconfigured' &&
    config.restToken !== 'unconfigured' &&
    config.restUrl.length > 0 &&
    config.restToken.length > 0
  );
}

export function createRedisClient(config: RedisClientConfig): RedisClient {
  const configured = isRedisConfigured(config);

  /**
   * One Upstash REST command. The body form `["GET", key]` is the documented pipeline shape;
   * the response is `{ result }` on success or `{ error }` on failure. Any transport failure,
   * timeout, non-2xx or `{ error }` becomes a `RedisUnavailableError` — the ONE error type
   * every caller knows how to handle.
   */
  async function command(args: (string | number)[]): Promise<unknown> {
    if (!configured) throw new RedisUnavailableError('unconfigured');

    let response: Response;
    try {
      response = await fetch(config.restUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.restToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(args),
        signal: AbortSignal.timeout(config.timeoutMs),
      });
    } catch (cause) {
      throw new RedisUnavailableError(cause instanceof Error ? cause.message : 'fetch failed');
    }

    if (!response.ok) throw new RedisUnavailableError(`HTTP ${response.status}`);

    const body = (await response.json()) as { result?: unknown; error?: string };
    if (typeof body.error === 'string') throw new RedisUnavailableError(body.error);
    return body.result ?? null;
  }

  return {
    async get(key) {
      const result = await command(['GET', key]);
      // We only ever SET strings, so a hit is a string and a miss is null.
      return typeof result === 'string' ? result : null;
    },
    async set(key, value) {
      await command(['SET', key, value]);
    },
    async setNx(key, value, ttlSeconds) {
      // Upstash returns "OK" when the key was set and null when NX prevented it (key existed).
      const result = await command(['SET', key, value, 'NX', 'EX', ttlSeconds]);
      return result === 'OK';
    },
    async del(key) {
      await command(['DEL', key]);
    },
    async incr(key) {
      return Number(await command(['INCR', key]));
    },
    async pexpire(key, ttlMs) {
      await command(['PEXPIRE', key, ttlMs]);
    },
  };
}
