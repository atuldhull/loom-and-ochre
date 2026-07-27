import { ContentBoundaryViolationError } from '@repo/adapter-sanity/mapper';
import { lastGoodKey, withLastGood } from '@repo/adapter-sanity/last-good';
import { resetContentOutageThrottle } from '@repo/adapter-sanity/report';
import { RedisUnavailableError, type RedisClient } from '@repo/adapter-upstash/client';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

/**
 * Phase 12B §2.3 / §6 — `withLastGood` NEVER throws, in any of the four failure paths, and it
 * keeps the shop selling when Sanity is down (FR-CMS-006, canon §13.9). Every case here also
 * asserts the promise RESOLVES — an await that rejected would fail the test, which is the
 * whole point: a throw here becomes a 500 on the storefront.
 */

type Sample = { readonly title: string };
const fresh: Sample = { title: 'live about' };
const cached: Sample = { title: 'cached about' };

/** A fake Redis whose behaviour each test dials in, recording the writes it receives. */
function makeRedis(behaviour: {
  onGet?: () => Promise<string | null>;
  onSet?: (key: string, value: string) => Promise<void>;
}): RedisClient & { setCalls: [string, string][]; pexpireCalls: unknown[][] } {
  const setCalls: [string, string][] = [];
  const pexpireCalls: unknown[][] = [];
  return {
    setCalls,
    pexpireCalls,
    get: behaviour.onGet ?? (() => Promise.resolve(null)),
    set:
      behaviour.onSet ??
      ((key, value) => {
        setCalls.push([key, value]);
        return Promise.resolve();
      }),
    del: () => Promise.resolve(),
    incr: () => Promise.resolve(1),
    setNx: () => Promise.resolve(true),
    pexpire: (...args: unknown[]) => {
      pexpireCalls.push(args);
      return Promise.resolve();
    },
  };
}

const warmCache = () => makeRedis({ onGet: () => Promise.resolve(JSON.stringify(cached)) });
const coldCache = () => makeRedis({ onGet: () => Promise.resolve(null) });
const deadCache = () =>
  makeRedis({
    onGet: () => Promise.reject(new RedisUnavailableError()),
    onSet: () => Promise.reject(new RedisUnavailableError()),
  });

const failFetch = (): Promise<Sample> => Promise.reject(new Error('Sanity 5xx'));

let errorSpy: MockInstance;

beforeEach(() => {
  resetContentOutageThrottle();
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('withLastGood — the last-good cache never throws', () => {
  it('given Sanity 5xx and a WARM cache, then it serves cached data, degraded: true', async () => {
    const result = await withLastGood(lastGoodKey('PAGE', 'warm'), failFetch, warmCache());
    expect(result).toEqual({ data: cached, degraded: true });
  });

  it('given Sanity 5xx and a COLD cache, then { data: null, degraded: true }', async () => {
    const result = await withLastGood(lastGoodKey('PAGE', 'cold'), failFetch, coldCache());
    expect(result).toEqual({ data: null, degraded: true });
  });

  it('given a document that FAILS the DM-10 boundary, then it degrades like an outage', async () => {
    const boundaryFail = (): Promise<Sample> =>
      Promise.reject(new ContentBoundaryViolationError('PAGE', ['$.priceMinor']));
    const warm = await withLastGood(lastGoodKey('PAGE', 'zod-warm'), boundaryFail, warmCache());
    expect(warm).toEqual({ data: cached, degraded: true });

    const cold = await withLastGood(lastGoodKey('PAGE', 'zod-cold'), boundaryFail, coldCache());
    expect(cold).toEqual({ data: null, degraded: true });
  });

  it('given Redis itself unavailable AND Sanity failing, then { data: null, degraded: true }', async () => {
    const result = await withLastGood(lastGoodKey('PAGE', 'both-down'), failFetch, deadCache());
    expect(result).toEqual({ data: null, degraded: true });
  });

  it('given a successful read, then it write-throughs with NO TTL and returns degraded: false', async () => {
    const redis = coldCache();
    const key = lastGoodKey('PAGE', 'ok');
    const result = await withLastGood(key, () => Promise.resolve(fresh), redis);
    expect(result).toEqual({ data: fresh, degraded: false });
    // Written exactly once, to the right key, with the serialised body — and NO expiry set.
    expect(redis.setCalls).toEqual([[key, JSON.stringify(fresh)]]);
    expect(redis.pexpireCalls).toEqual([]);
  });

  it('given a successful read but a DEAD cache on write, then it still returns the live data', async () => {
    // AC 3: a dead cache degrades write-through, it does not break the read.
    const result = await withLastGood(
      lastGoodKey('PAGE', 'write-fail'),
      () => Promise.resolve(fresh),
      deadCache(),
    );
    expect(result).toEqual({ data: fresh, degraded: false });
  });

  it('given Sanity returns null (no such document), then { data: null, degraded: false }', async () => {
    // A not-found is NOT an outage — the pipe is healthy, the document simply does not exist.
    const result = await withLastGood(
      lastGoodKey('PAGE', 'missing'),
      () => Promise.resolve(null),
      coldCache(),
    );
    expect(result).toEqual({ data: null, degraded: false });
  });
});

describe('withLastGood — outage reporting is throttled', () => {
  it('given repeated failures on one key, then Sentry is called at most once per 5 minutes', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-18T00:00:00.000Z'));
    const key = lastGoodKey('PAGE', 'throttled');

    await withLastGood(key, failFetch, coldCache());
    await withLastGood(key, failFetch, coldCache());
    await withLastGood(key, failFetch, coldCache());
    expect(errorSpy).toHaveBeenCalledTimes(1);

    // Cross the 5-minute window — a still-persistent outage is worth one more line.
    vi.advanceTimersByTime(5 * 60_000 + 1);
    await withLastGood(key, failFetch, coldCache());
    expect(errorSpy).toHaveBeenCalledTimes(2);
  });

  it('given failures on DIFFERENT keys, then each key reports independently', async () => {
    await withLastGood(lastGoodKey('PAGE', 'k1'), failFetch, coldCache());
    await withLastGood(lastGoodKey('PAGE', 'k2'), failFetch, coldCache());
    expect(errorSpy).toHaveBeenCalledTimes(2);
  });
});
