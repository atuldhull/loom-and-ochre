import { adminSecurityHeaders } from './security-headers';

/**
 * THE LOCKED ROOM (phase 30d §2.2) — the one 200 on this origin that is not `/signin`.
 *
 * It is a **separate response shape** from the frozen 404 on purpose: a signed-in owner is
 * allowed to be told something, and a stranger is not. Everything a stranger can reach is still
 * the one 404 body, byte for byte.
 *
 * Hand-written HTML, not React: `/` is a route handler (phase 30a §1.1 H), the screen is one line
 * of copy and one POST form, and `SEC-260` wants **zero scripts** on this origin — a rendered page
 * would ship Next's bundles and a build id for no gain. Semantic, unstyled, one `<h1>`, no client
 * JS, no third-party anything. The admin design system is phases 32+.
 */

/** The sign-out endpoint. One constant, so the form and the route cannot drift apart. */
export const ADMIN_SIGNOUT_PATH = '/api/admin/signout';

/**
 * Exactly what the owner sees, and the whole truth about what this build can do.
 *
 * Phase 31c rewrote it: passkey enrolment IS built now, and reaching this page means two
 * passkeys exist and the recovery codes are acknowledged. It is the **bare stub** §2.4 permits
 * as `Finish setup`'s landing place — no Today, no nav, no Console chrome. Phase 40 owns `/`.
 */
export const LOCKED_CONSOLE_COPY =
  'Your Console is secured. Two passkeys are enrolled and your recovery codes are saved. ' +
  'There is nothing else here yet.';

/** The only control on the page. `SEC-ADM-05`: sign out is one of the two things it may do. */
export const SIGN_OUT_LABEL = 'Sign out';

export const LOCKED_CONSOLE_HTML =
  '<!doctype html>\n' +
  '<html lang="en">\n' +
  '<head>\n' +
  '<meta charset="utf-8">\n' +
  '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
  '<meta name="robots" content="noindex, nofollow">\n' +
  '<title>Studio Console</title>\n' +
  '</head>\n' +
  '<body>\n' +
  '<main>\n' +
  `<h1>${LOCKED_CONSOLE_COPY}</h1>\n` +
  `<form method="post" action="${ADMIN_SIGNOUT_PATH}">\n` +
  `<button type="submit">${SIGN_OUT_LABEL}</button>\n` +
  '</form>\n' +
  '</main>\n' +
  '</body>\n' +
  '</html>\n';

/**
 * The same header set every other response on this origin carries (`no-store`, `noindex`,
 * `script-src 'none'`, `frame-ancestors 'none'`), and **no `Set-Cookie`**: this phase mints
 * nothing on the request path. `nonce: null` because there is no script to nonce.
 */
export function lockedConsoleResponse(): Response {
  return new Response(LOCKED_CONSOLE_HTML, {
    status: 200,
    headers: {
      ...adminSecurityHeaders({ pathname: '/', nonce: null }),
      'content-type': 'text/html; charset=utf-8',
    },
  });
}
