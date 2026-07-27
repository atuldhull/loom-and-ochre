import { expect, test } from '@playwright/test';

import {
  ADMIN_COOKIE,
  CUSTOMER_COOKIE,
  PUBLIC_ROUTES,
  renderedDocument,
  sha256,
} from './_public-origin';

/**
 * `SEC-203` / phase 30c AC 2 — AN ADMIN COOKIE CHANGES ZERO BYTES OF THE SHOP.
 *
 * Every public route is rendered twice with the CUSTOMER COOKIE HELD CONSTANT: once with the
 * `__Host-admin_session` cookie attached and once without. The documents are identical. Then
 * again for the logged-out pair: no cookies at all vs the admin cookie alone.
 *
 * §1.1 I: the diff is deliberately NOT "no cookies" against "customer cookie" — a signed-in
 * customer legitimately sees her first name in the header, which is `SEC-203`'s own carve-out.
 * The admin cookie is the thing that must make no difference, because nothing on this origin
 * reads it. There is no code to review for that claim; there is only this measurement.
 *
 * Each route is also fetched TWICE WITH THE SAME COOKIES — the control. It proves the
 * normalisation in `renderedDocument` removes only per-request noise that has nothing to do
 * with cookies: if the control pair were not identical under it, the cookie comparison would
 * mean nothing.
 */

test.describe('SEC-203 — the shop renders identically with an admin cookie attached', () => {
  for (const route of PUBLIC_ROUTES) {
    test(`given ${route} with the customer cookie held constant, when the admin cookie is attached, then the document is byte-identical (AC 2)`, async ({
      request,
    }) => {
      const fetchDocument = async (cookie: string) => {
        const response = await request.get(route, { headers: { cookie } });
        return { status: response.status(), document: renderedDocument(await response.text()) };
      };

      // The control: same cookies, twice. Anything that differs here is per-request noise, and
      // the normalisation is only allowed to remove noise of exactly this kind.
      const control1 = await fetchDocument(CUSTOMER_COOKIE);
      const control2 = await fetchDocument(CUSTOMER_COOKIE);
      expect(sha256(control2.document), `${route} must be a pure function of its route`).toBe(
        sha256(control1.document),
      );

      // The measurement: customer cookie held constant, admin cookie added.
      const withAdmin = await fetchDocument(`${CUSTOMER_COOKIE}; ${ADMIN_COOKIE}`);
      expect(withAdmin.status).toBe(control1.status);
      expect(
        sha256(withAdmin.document),
        `${route} must not change one byte because an admin cookie was attached`,
      ).toBe(sha256(control1.document));

      // The logged-out pair: no cookies at all vs the admin cookie alone.
      const anonymous = await fetchDocument('');
      const anonymousWithAdmin = await fetchDocument(ADMIN_COOKIE);
      expect(anonymousWithAdmin.status).toBe(anonymous.status);
      expect(sha256(anonymousWithAdmin.document), `${route}, logged out, must not change`).toBe(
        sha256(anonymous.document),
      );
    });
  }
});
