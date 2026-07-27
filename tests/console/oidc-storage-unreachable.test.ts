// FIRST IMPORT, DELIBERATELY. It points this module registry's console env at an unresolvable
// database before `apps/console/src/env.ts` parses. See the helper.
import './helpers/configure-storage-unreachable';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { GET as unmatchedGet } from '../../apps/console/src/app/[...unmatched]/route';
import { GET as callbackGet } from '../../apps/console/src/app/api/admin/oidc/callback/route';
import { POST as startPost } from '../../apps/console/src/app/api/admin/oidc/start/route';
import { consoleDatabase } from '../../apps/console/src/server/database';

import { snapshotResponse } from './helpers/admin-session-fixtures';
import {
  callbackRequest,
  installGoogleStub,
  startRequest,
  uniqueTestIp,
  type GoogleStub,
} from './helpers/google-oidc-fixtures';

/**
 * `SEC-238` / phase 30e AC 9 — **with Redis and Postgres both unreachable, admin sign-in is
 * DENIED**, end to end, through the real route handlers.
 *
 * Nothing is mocked. The console in this module registry genuinely cannot reach a database (an
 * `.invalid` host) and genuinely has no Redis (the UNCONFIGURED default), so
 * `checkAdminSignInLimit` cannot read a count — and a limiter that cannot read a count has
 * exactly one answer. **An admin door that opens because a cache fell over is not a door.**
 *
 * A failure here would not be a slow sign-in. It would be an open one.
 */

let google: GoogleStub;

beforeAll(async () => {
  google = await installGoogleStub();
});

afterAll(async () => {
  google.restore();
  // The pools never connected, but they still hold sockets' worth of state; close them so the
  // worker can exit.
  await consoleDatabase.pools.pool.end().catch(() => undefined);
  await consoleDatabase.pools.poolUnpooled.end().catch(() => undefined);
});

describe('the admin door with no Redis and no Postgres', () => {
  it('given both storage tiers are unreachable, when the sign-in start is posted, then it is DENIED with the generic 404 — never a redirect to Google', async () => {
    const response = await startPost(startRequest(uniqueTestIp()));

    const actual = await snapshotResponse(response);
    const reference = await snapshotResponse(await unmatchedGet());

    expect(response.status).toBe(404);
    expect(response.headers.get('location')).toBeNull();
    expect(actual.body).toBe(reference.body);
    expect(actual.headers).toStrictEqual(reference.headers);
    expect(response.headers.getSetCookie()).toStrictEqual([]);
  });

  it('given both storage tiers are unreachable, when an OAuth completion arrives, then it is DENIED with the generic 404 and sets no cookie', async () => {
    const response = await callbackGet(
      callbackRequest({ code: 'a-real-code', state: 'anything', ip: uniqueTestIp() }),
    );

    const actual = await snapshotResponse(response);
    const reference = await snapshotResponse(await unmatchedGet());

    expect(response.status).toBe(404);
    expect(actual.body).toBe(reference.body);
    expect(actual.headers).toStrictEqual(reference.headers);
    expect(response.headers.getSetCookie()).toStrictEqual([]);
  });
});
