import { expect, test } from '@playwright/test';

import {
  ADMIN_COOKIE,
  ADMIN_COOKIE_NAME,
  ADMIN_SHAPED_PATHS,
  CUSTOMER_COOKIE,
  PUBLIC_ROUTES,
} from './_public-origin';

/**
 * `SEC-202`, the half that lives on the public origin / phase 30c AC 11 — NO `www.` RESPONSE
 * EVER CARRIES THE ADMIN COOKIE.
 *
 * A bundle scan cannot see this one: it is about what the server puts on the wire. Every public
 * route and every admin-shaped 404 is crawled twice — with the admin cookie attached and
 * without — and no response may set a cookie named `__Host-admin_session`. The storefront must
 * neither SET it nor ECHO it back.
 *
 * (`SEC-202`'s other half — the admin cookie carries no `Domain` and `Path=/` — is phase 30d's
 * AC 4, on the origin that actually mints it.)
 */

const ALL_PATHS = [...new Set([...PUBLIC_ROUTES, ...ADMIN_SHAPED_PATHS])];

function setCookieNames(headers: { name: string; value: string }[]): string[] {
  return headers
    .filter((header) => header.name.toLowerCase() === 'set-cookie')
    .map((header) => header.value.split('=')[0]?.trim() ?? '');
}

test.describe('SEC-202 — the shop never sets the admin session cookie', () => {
  test('given every public route and every admin-shaped 404, when crawled without the admin cookie, then no response sets it (AC 11)', async ({
    request,
  }) => {
    for (const path of ALL_PATHS) {
      const response = await request.get(path, { headers: { cookie: CUSTOMER_COOKIE } });
      expect(
        setCookieNames(response.headersArray()),
        `${path} must not set ${ADMIN_COOKIE_NAME}`,
      ).not.toContain(ADMIN_COOKIE_NAME);
    }
  });

  test('given the admin cookie attached to a www. request, when every route answers, then it is never echoed back in a Set-Cookie (AC 11)', async ({
    request,
  }) => {
    for (const path of ALL_PATHS) {
      const response = await request.get(path, {
        headers: { cookie: `${CUSTOMER_COOKIE}; ${ADMIN_COOKIE}` },
      });
      expect(
        setCookieNames(response.headersArray()),
        `${path} must not echo ${ADMIN_COOKIE_NAME}`,
      ).not.toContain(ADMIN_COOKIE_NAME);
    }
  });

  test('given the enquiry endpoint, when it is POSTed to, then it sets no admin cookie either — the one route that writes', async ({
    request,
  }) => {
    // The public origin's only mutating endpoint today (phase 14e). It will refuse the payload;
    // what matters here is the header set on the way back.
    const response = await request.post('/api/enquiry', {
      headers: {
        cookie: `${CUSTOMER_COOKIE}; ${ADMIN_COOKIE}`,
        'content-type': 'application/json',
      },
      data: {},
      failOnStatusCode: false,
    });
    expect(setCookieNames(response.headersArray())).not.toContain(ADMIN_COOKIE_NAME);
  });
});
