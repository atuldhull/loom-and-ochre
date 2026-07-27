import crypto from 'node:crypto';

/**
 * Shared vocabulary for the three phase-30c security specs (`SEC-200`, `SEC-202`, `SEC-203`).
 *
 * Nothing here is a fixture in the usual sense: the admin cookie name is a STRING, not a
 * session. Nothing on the public origin sets it, reads it or knows it exists — proving exactly
 * that is the point of these three files.
 */

/**
 * The admin session cookie name (`SEC-202`). Phase 30d mints it on `admin.`; here it is only
 * ever attached to a `www.` request to prove the public origin ignores it. The VALUE is
 * deliberately arbitrary — if the storefront ever behaves differently because of it, the value
 * was never the point.
 */
export const ADMIN_COOKIE_NAME = '__Host-admin_session';
export const ADMIN_COOKIE = `${ADMIN_COOKIE_NAME}=this-value-is-never-read-by-the-shop`;

/**
 * A customer cookie, HELD CONSTANT across both renders of every pair (phase 30c §1.1 I).
 * `SEC-203` says "renders identically"; the PRD's own carve-out is that a signed-in customer
 * legitimately sees her first name in the header, so the honest diff holds the customer
 * identity fixed and varies ONLY the admin cookie. There is no customer session in the build
 * yet (phase 16 owns it), so this is a constant, inert cookie — its job is to be present and
 * unchanged in both halves of the pair.
 */
export const CUSTOMER_COOKIE = 'bua_customer_probe=held-constant-across-both-renders';

/**
 * Every public route, with real seeded slugs. Add a route here when one is added to the app;
 * a route that is not in this list is a route nobody proved is silent.
 */
export const PUBLIC_ROUTES = [
  '/',
  '/shop',
  '/shop/gond',
  '/shop/madhubani-mithila',
  '/shop/pichwai-kalamkari',
  '/products/hornbill-in-the-flame-tree',
  '/products/the-tree-of-life-at-first-light',
  '/products/srinathji-at-sharad-purnima',
  '/collections/gifts-for-a-new-home',
  '/collections/the-sold-archive',
  '/journal',
  '/journal/grinding-ochre',
  '/pages/faq',
  '/pages/care',
  '/pages/returns',
  '/pages/gpsr',
  '/pages/contact',
  '/studio',
  '/sitemap',
  '/gone',
  '/robots.txt',
  '/sitemap.xml',
  '/sitemap-products.xml',
  '/healthz',
  // The 404 itself, and an admin-shaped 404: the pages a prober actually asks for.
  '/asdf1234',
  '/admin',
] as const;

/**
 * THE 30 ADMIN-SHAPED PATHS (`SEC-200`, AC 1). Enumerated, not generated: a list you cannot
 * read is a list nobody can check.
 *
 * `/studio` IS NOT IN THIS LIST, and that is a canon correction, not an omission. Phase 30c
 * §2.1 lists it among the admin-shaped paths, but on this storefront `/studio` is `PAGE-050`,
 * the maker's own page — a real, public, 200-returning page about Aarti's workshop (phase 14d).
 * 404-ing it would delete a shipped page. The CMS-shaped variants a prober would actually try
 * (`/studio/desk`, `/studio/admin`, `/cms`, `/sanity`) are here in its place.
 */
export const ADMIN_SHAPED_PATHS = [
  '/admin',
  '/admin/',
  '/admin/login',
  '/admin/orders',
  '/admin/settings/passkeys',
  '/Admin',
  '/ADMIN',
  '/administrator',
  '/wp-admin',
  '/wp-admin/',
  '/wp-admin/setup-config.php',
  '/wp-login.php',
  '/wp-content/plugins/hello.php',
  '/console',
  '/console/',
  '/console/orders',
  '/dashboard',
  '/dashboard/orders',
  '/login',
  '/login/',
  '/signin',
  '/sign-in',
  '/auth/login',
  '/api/admin/health',
  '/api/admin/orders',
  '/api/auth/session',
  '/studio/desk',
  '/studio/admin',
  '/cms',
  '/sanity',
] as const;

/** The nonsense path every 404 is compared against. */
export const RANDOM_PATH = '/asdf1234';

/**
 * THE NORMALISATION, and why it exists.
 *
 * Two bytes in a Next 16 response are not a function of the route, and neither is ours:
 *
 *  1. **React's flight payload** — the `self.__next_f.push(...)` script tags. It carries the
 *     row ids of the streamed segments, which swap order between two IDENTICAL requests to the
 *     SAME path, and it echoes the URL the client itself asked for. Two consecutive requests to
 *     `/admin` differ in these bytes; so do two consecutive requests to `/`. A raw body hash is
 *     therefore not equal to ITSELF, and asserting on one would be asserting on nothing.
 *  2. **The contact form's signed render token** — issued per request from the server clock
 *     (phase 14e), deliberately, so the <1.5 s timing check works. And `/healthz`'s `checkedAt`.
 *
 * So the specs compare THE RENDERED DOCUMENT: everything a prober can see, with the flight
 * payload removed and the two per-request values masked. Every one of those exclusions is
 * cookie-INDEPENDENT and is proved so in `sec-203`, which asserts the control pair (same
 * cookies, twice) is identical under exactly the same normalisation.
 */
export function renderedDocument(html: string): string {
  return html
    .replace(/<script>self\.__next_f\.push\([\s\S]*?\)<\/script>/g, '')
    .replace(/name="formToken" value="[^"]*"/g, 'name="formToken" value="<per-request>"')
    .replace(/"checkedAt":"[^"]*"/g, '"checkedAt":"<per-request>"');
}

export function sha256(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}
