// FIRST IMPORT, DELIBERATELY — see `../console/helpers/configure-google-env.ts`.
import '../console/helpers/configure-google-env';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { GET as unmatchedGet } from '../../apps/console/src/app/[...unmatched]/route';
import { GET as callbackGet } from '../../apps/console/src/app/api/admin/oidc/callback/route';
import { POST as startPost } from '../../apps/console/src/app/api/admin/oidc/start/route';
import { ADMIN_TIMING_FLOOR_MS } from '../../apps/console/src/server/not-found-response';
import { closeConsolePools } from '../console/helpers/admin-session-fixtures';
import {
  TIMING_SAMPLE_COUNT,
  timingInactiveSub,
  timingNoRowSub,
} from '../console/helpers/configure-google-env';
import {
  callbackRequest,
  deleteOidcFixtures,
  deleteTestSignInAttempts,
  flowCookieValueFrom,
  insertAdminUserFor,
  installGoogleStub,
  openFlowCookie,
  startRequest,
  uniqueTestIp,
  type GoogleStub,
} from '../console/helpers/google-oidc-fixtures';

/**
 * `SEC-204` — THE TIMING ORACLE, MEASURED (phase 30e AC 10).
 *
 * Fifty samples of each of the three denial cases, plus fifty of a path that simply does not
 * exist. The medians must differ by **less than 50 ms** and every one of them must exceed the
 * **400 ms** floor, because response time is the last channel left once the body, the status and
 * the headers have all been made identical: an attacker who can tell "we looked you up in
 * Postgres and refused you" from "there is nothing here" has an admin-origin oracle, and
 * `SEC-236` says there must not be one.
 *
 * **This spec is deliberately slow — 200 sequential requests, each floored at 400 ms, is roughly
 * a minute and a half.** Sampling them in parallel would measure the event loop instead of the
 * door, so they run one at a time.
 *
 * **It writes 100 permanent `AuditLog` rows** (one per allowlisted-but-refused sample; the
 * non-allowlisted samples write one each too, so 150 in total). `AuditLog` is append-only at the
 * database and nothing can delete them — that is the table's whole purpose. They are honest
 * evidence of exactly what happened, and they are what `SEC-228` bounds.
 *
 * Every sample uses its own client address and its own Google subject: `START_PER_SUB` is ten an
 * hour and `REJECTED_COMPLETION_PER_IP` is three, so a spec that reused either would stop
 * measuring the case it came to measure after a handful of samples.
 */

let google: GoogleStub;
const createdAdminUserIds: string[] = [];

/** Three minutes of samples plus fixtures. The project default (30 s) is nowhere near enough. */
const TIMING_TEST_TIMEOUT_MS = 420_000;

/** Every Google subject this file names — the only counter windows it may clear (see the helper). */
const TIMING_SUBS: string[] = [];
for (let index = 0; index < TIMING_SAMPLE_COUNT; index += 1) {
  TIMING_SUBS.push(
    `30e-timing-stranger-${String(index)}`,
    timingNoRowSub(index),
    timingInactiveSub(index),
  );
}

beforeAll(async () => {
  await deleteTestSignInAttempts(TIMING_SUBS);
  google = await installGoogleStub();
  for (let index = 0; index < TIMING_SAMPLE_COUNT; index += 1) {
    createdAdminUserIds.push(await insertAdminUserFor(timingInactiveSub(index), false));
  }
}, TIMING_TEST_TIMEOUT_MS);

afterAll(async () => {
  google.restore();
  await deleteOidcFixtures(createdAdminUserIds);
  await deleteTestSignInAttempts(TIMING_SUBS);
  await closeConsolePools();
}, TIMING_TEST_TIMEOUT_MS);

function median(samples: readonly number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
    : (sorted[middle] ?? 0);
}

/** One complete, honest, Google-authenticated completion for `sub`, timed. */
async function timeDeniedCompletion(sub: string): Promise<number> {
  const ip = uniqueTestIp();
  const started = await startPost(startRequest(ip));
  const flowCookie = flowCookieValueFrom(started);
  const flow = await openFlowCookie(flowCookie);
  google.setIdToken(await google.signIdToken({ sub, nonce: flow.nonce }));

  const request = callbackRequest({ code: 'a-real-code', state: flow.state, flowCookie, ip });
  const startedAt = Date.now();
  const response = await callbackGet(request);
  const elapsed = Date.now() - startedAt;

  expect(response.status).toBe(404);
  expect(response.headers.getSetCookie()).toStrictEqual([]);
  return elapsed;
}

async function timeNonexistentPath(): Promise<number> {
  const startedAt = Date.now();
  const response = await unmatchedGet();
  const elapsed = Date.now() - startedAt;
  expect(response.status).toBe(404);
  return elapsed;
}

describe('SEC-204 — the three denial cases and a nonexistent path are indistinguishable in time', () => {
  it(
    'given fifty samples of each, when their medians are compared, then they differ by under 50 ms and all exceed the 400 ms floor',
    async () => {
      const notAllowlisted: number[] = [];
      const noAdminUser: number[] = [];
      const inactiveAdminUser: number[] = [];
      const nonexistentPath: number[] = [];

      for (let index = 0; index < TIMING_SAMPLE_COUNT; index += 1) {
        notAllowlisted.push(await timeDeniedCompletion(`30e-timing-stranger-${String(index)}`));
        noAdminUser.push(await timeDeniedCompletion(timingNoRowSub(index)));
        inactiveAdminUser.push(await timeDeniedCompletion(timingInactiveSub(index)));
        nonexistentPath.push(await timeNonexistentPath());
      }

      const medians = {
        notAllowlisted: median(notAllowlisted),
        noAdminUser: median(noAdminUser),
        inactiveAdminUser: median(inactiveAdminUser),
        nonexistentPath: median(nonexistentPath),
      };

      // Every single sample, in every case, is at or past the floor. `>=`, not `>`: the sleep
      // targets `startedAt + 400 ms + jitter`, and a draw whose jitter rounds to zero lands
      // exactly on 400 at millisecond resolution. That IS the floor holding, not a breach — the
      // AC's "all exceed 400 ms" is about the four medians, which are asserted with `>` below.
      for (const samples of [notAllowlisted, noAdminUser, inactiveAdminUser, nonexistentPath]) {
        expect(Math.min(...samples)).toBeGreaterThanOrEqual(ADMIN_TIMING_FLOOR_MS);
      }

      const values = Object.values(medians);
      const spread = Math.max(...values) - Math.min(...values);
      // The measurement is the deliverable here, not just the verdict: phase 30e §8 asks for the
      // three denial timings, and a reader of a green run should be able to see them.
      console.info('SEC-204 medians (ms):', { ...medians, spread });
      expect(spread).toBeLessThan(50);
      for (const value of values) expect(value).toBeGreaterThan(ADMIN_TIMING_FLOOR_MS);
    },
    TIMING_TEST_TIMEOUT_MS,
  );
});
