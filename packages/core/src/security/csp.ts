/**
 * core/security/csp — THE ONE CSP + security-header builder, PURE and framework-free (phase 49A).
 *
 * Both origins build their headers here and nowhere else: the storefront proxy, the console proxy,
 * and the console's frozen generic-404 (`genericAdminNotFound`, `nonce: null`) all call the same
 * two functions, so the policy cannot drift between them. PRD §19.6.3 (the directive list) and
 * §19.8.3 (the header table) are the source; `AMENDMENT-01` (hosted checkout, `NFR-SEC-270`) amends
 * what `/checkout/*` may allow — see `checkoutNarrowing` below.
 *
 * **`core/` hard-codes NO vendor host and imports NO vendor SDK** (`_context.md` §3, §8). Every host
 * that appears in a directive arrives as an INPUT on `CspContext.hosts` (the app resolves them from
 * its own `env.ts`) or on `CspContext.activeGateway` (the gateway adapter's own `csp.ts`
 * contribution). This module composes strings; it never says "Razorpay", "PostHog", "Sentry" or
 * "Cloudinary" — the closest it comes is a field NAME, which is not a host.
 *
 * No `any`. No framework import. No clock, no I/O, no randomness — the nonce is an input, minted
 * once per response in middleware (`SEC-262`).
 */

export type Origin = 'PUBLIC' | 'ADMIN';

/**
 * A gateway adapter's CSP contribution (`adapters/{razorpay,stripe}/csp.ts`). Under hosted checkout
 * the customer is redirected AWAY to the gateway's own page (`AMENDMENT-01`, `NFR-SEC-270`), so the
 * ONLY thing a gateway contributes to OUR policy is the `form-action` origin the 303 targets — there
 * is no script host, no frame host and no connect host, because none of the gateway loads here.
 *
 * `activeGateway` is `null` in M1 (enquiry-only; no gateway adapter exists yet), and `form-action`
 * then collapses to `'self'`. The type exists so M2 can wire a real contribution without touching
 * this file.
 */
export type GatewayCspContribution = {
  /** The gateway's hosted-page origin(s), e.g. `https://checkout.razorpay.com`. `form-action` only. */
  readonly formAction: readonly string[];
};

/**
 * The vendor hosts, as INPUTS. Each is the bare origin (`https://host`), or `null` when the vendor
 * has no account configured yet (M1: PostHog and Sentry are unconfigured — `buildCsp` composes
 * cleanly with `null` and simply omits them).
 *
 * **Cloudinary is TWO hosts, deliberately split** (a documented deviation from the phase file's
 * single `cloudinary: string`): the DELIVERY host `res.cloudinary.com` lands in `img-src`/`media-src`
 * on the public origin, while the signed-upload host `api.cloudinary.com` lands in `connect-src` on
 * the admin origin (phase 35h's browser→Cloudinary direct upload). They are different subdomains in
 * different directives on different origins, so one string cannot carry both. Neither is
 * brand-specific — the cloud NAME lives in the URL path, not the host (D3) — so the app supplies them
 * as constants and `core/` still names no vendor.
 */
export type CspHosts = {
  readonly posthog: string | null;
  readonly sentryIngest: string | null;
  /** `https://res.cloudinary.com` — image/media delivery (public `img-src`/`media-src`). */
  readonly cloudinaryDelivery: string;
  /** `https://api.cloudinary.com` — signed direct upload (admin `connect-src`), or `null`. */
  readonly cloudinaryUpload: string | null;
};

export type CspContext = {
  readonly origin: Origin;
  /** `null` ⇒ a frozen, nonce-free policy with `script-src 'none'` (the admin generic-404, §1.2). */
  readonly nonce: string | null;
  readonly path: string;
  readonly activeGateway: GatewayCspContribution | null;
  readonly hosts: CspHosts;
  /** `true` builds the `Content-Security-Policy-Report-Only` value (the next, tighter policy). */
  readonly reportOnly: boolean;
  /**
   * `true` ONLY under `next dev` (the app passes `process.env.NODE_ENV === 'development'`; NEVER true
   * in `next start`/production and NEVER true under `NODE_ENV=test`, so the enforced prod policy — and
   * every test that asserts it, including the SEC-213 frozen-404 diff — is unchanged). Next's dev
   * server (HMR, React-refresh, the error overlay) uses `eval` and `innerHTML`, which the strict prod
   * policy rightly refuses; in dev only, `script-src` gains `'unsafe-eval'` and the Trusted-Types
   * directives are dropped so `pnpm dev` boots. Optional; absent ⇒ the strict production policy.
   */
  readonly dev?: boolean;
};

/**
 * `SEC-265` / §19.8.3. `max-age` is two years — the preload-list minimum — and `preload` is the
 * point of the header.
 */
export const HSTS_VALUE = 'max-age=31536000; includeSubDomains; preload';

/**
 * §19.8.3, "Deny everything unused". The PRD prints `payment=(self)` "where a gateway needs it" —
 * but under hosted checkout NO gateway loads on our origin (`NFR-SEC-270`), so the Payment Request
 * API is never used here and `payment=()` is correct on BOTH origins. (Deviation from the PRD's
 * literal `payment=(self)`, forced by `AMENDMENT-01`; flagged in the phase report.)
 */
export const PERMISSIONS_POLICY_VALUE =
  'accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), usb=(), payment=(), interest-cohort=()';

/** §19.8.3's last row. The `report-to csp` directive is inert without this header. Same-origin. */
export const REPORTING_ENDPOINTS_VALUE = 'csp="/api/csp-report"';

/** The path the CSP `report-to` group and `Reporting-Endpoints` point at, on each origin. */
export const CSP_REPORT_PATH = '/api/csp-report';

/**
 * The public path prefixes that carry `Cache-Control: private, no-store` (§19.8.3): a shared cache
 * holding a personalised page is a data breach, and a cached page carries a stale nonce, which is a
 * bypass (§19.6.3). The admin origin is `no-store` on EVERY response regardless of this list.
 */
export const PUBLIC_NO_STORE_PREFIXES = ['/checkout', '/cart', '/account', '/orders', '/preview'] as const;

/**
 * The public path prefixes that carry `X-Robots-Tag: noindex, nofollow` (§19.8.3). The admin origin
 * carries it on EVERY response regardless of this list. `/wishlist/{shareToken}` is a share link.
 */
export const PUBLIC_NOINDEX_PREFIXES = ['/checkout', '/cart', '/account', '/orders', '/wishlist'] as const;

/**
 * The extensions of the public MEDIA responses that carry `Cross-Origin-Resource-Policy:
 * cross-origin` (§19.8.3: "cross-origin on public media only") so a gallery image or a font can be
 * embedded off-origin. Everything else — HTML, JSON, our JS/CSS chunks — stays `same-origin`.
 */
const PUBLIC_MEDIA_EXTENSIONS = new Set([
  'woff2', 'woff', 'ttf', 'otf', 'png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'svg', 'mp4', 'webm', 'ogg', 'mp3',
]);

/**
 * The Trusted-Types policy names we ACTUALLY create, named exactly (§2.1: "name only the policies
 * you create"). `default` is installed by `ui/security/TrustedTypesBootstrap`; `nextjs` is the
 * policy Next's own script loader creates under `require-trusted-types-for`.
 */
const TRUSTED_TYPES_POLICIES = 'default nextjs';

/**
 * A-T-08 (§2.3). The (origin, path-prefix) pairs on which `require-trusted-types-for 'script'` is
 * EMITTED IN THE REPORT-ONLY HEADER ONLY, never the enforcing one — the single, narrow escape the
 * phase file permits when a genuine, named, currently-loaded script cannot be made Trusted-Types
 * clean. Every entry here MUST have a dated, owner-named counterpart in `docs/security/exceptions.md`
 * (AC 3). **Seeded EMPTY: Trusted Types is enforcing on both origins.** If an entry is ever added,
 * `tests/security/trusted-types-exception.test.ts` asserts all four AC-3 conditions.
 */
export const TRUSTED_TYPES_REPORT_ONLY: readonly { readonly origin: Origin; readonly prefix: string }[] = [];

// ---------------------------------------------------------------------------------------------
// path classification — pure predicates over the request path
// ---------------------------------------------------------------------------------------------

/** `true` for `/checkout` and anything under it (`AMENDMENT-01`'s narrowing target). */
export function isCheckoutPath(path: string): boolean {
  return path === '/checkout' || path.startsWith('/checkout/');
}

function hasPrefix(path: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

function fileExtension(path: string): string {
  const lastSegment = path.split('/').pop() ?? '';
  const dot = lastSegment.lastIndexOf('.');
  return dot === -1 ? '' : lastSegment.slice(dot + 1).toLowerCase();
}

/** `true` when this response carries `Cache-Control: private, no-store`. */
export function isNoStore(ctx: Pick<CspContext, 'origin' | 'path'>): boolean {
  return ctx.origin === 'ADMIN' || hasPrefix(ctx.path, PUBLIC_NO_STORE_PREFIXES);
}

/** `true` when this response carries `X-Robots-Tag: noindex, nofollow`. */
export function isNoindex(ctx: Pick<CspContext, 'origin' | 'path'>): boolean {
  return ctx.origin === 'ADMIN' || hasPrefix(ctx.path, PUBLIC_NOINDEX_PREFIXES);
}

/** `true` when this response carries `Cross-Origin-Resource-Policy: cross-origin` (public media). */
export function isPublicMedia(ctx: Pick<CspContext, 'origin' | 'path'>): boolean {
  return ctx.origin === 'PUBLIC' && PUBLIC_MEDIA_EXTENSIONS.has(fileExtension(ctx.path));
}

/** Whether `require-trusted-types-for 'script'` enforces here, or only reports (A-T-08). */
export function trustedTypesEnforced(ctx: Pick<CspContext, 'origin' | 'path'>): boolean {
  return !TRUSTED_TYPES_REPORT_ONLY.some(
    (entry) => entry.origin === ctx.origin && (ctx.path === entry.prefix || ctx.path.startsWith(entry.prefix)),
  );
}

// ---------------------------------------------------------------------------------------------
// the CSP string
// ---------------------------------------------------------------------------------------------

/** Drop `null`/empty tokens and join, so a `null` host simply disappears from its directive. */
function directive(name: string, tokens: readonly (string | null)[]): string {
  const present = tokens.filter((token): token is string => token !== null && token.length > 0);
  return `${name} ${present.join(' ')}`;
}

/**
 * The serialised `Content-Security-Policy` (or `-Report-Only`, when `ctx.reportOnly`) value.
 *
 * `nonce: null` ⇒ `script-src 'none'` and NO `nonce-` token anywhere in the string (the frozen
 * admin-404, §1.2). Directive order is fixed, so two calls with the same context are byte-identical.
 */
export function buildCsp(ctx: CspContext): string {
  const admin = ctx.origin === 'ADMIN';
  const checkout = ctx.origin === 'PUBLIC' && isCheckoutPath(ctx.path);
  const nonce = ctx.nonce;

  // --- script-src ---------------------------------------------------------------------------
  // `nonce: null` ⇒ `'none'` (frozen 404). Admin & checkout: nonce + strict-dynamic, ZERO
  // third-party — no `https:`/`'unsafe-inline'` fallback (SEC-260, and §1.3's "nonce only" on
  // checkout). Public non-checkout: the fallback tokens too, ignored by every browser that
  // understands `strict-dynamic` (§19.6.3) — but DROPPED in the report-only (tighter) policy.
  let scriptSrc: string;
  if (nonce === null) {
    scriptSrc = "script-src 'none'";
  } else {
    const tokens = [`'nonce-${nonce}'`, "'strict-dynamic'"];
    if (!admin && !checkout && !ctx.reportOnly) tokens.push('https:', "'unsafe-inline'");
    // DEV ONLY (§ dev note on CspContext): Next's HMR / React-refresh run `eval`. `'strict-dynamic'`
    // still ignores hosts/`'unsafe-inline'`, so this widens nothing a modern browser honours beyond
    // eval, and it is never emitted in production or under `NODE_ENV=test`.
    if (ctx.dev === true) tokens.push("'unsafe-eval'");
    scriptSrc = `script-src ${tokens.join(' ')}`;
  }

  // --- style-src: 'self' plus our nonce when we have one. NEVER 'unsafe-inline'. --------------
  const styleSrc = directive('style-src', ["'self'", nonce === null ? null : `'nonce-${nonce}'`]);

  // --- connect-src: same-origin, plus exactly the vendors this origin/path reaches -----------
  let connectTokens: (string | null)[];
  if (admin) {
    // SEC-260 / SEC-262: our API is same-origin; Cloudinary's signed-upload endpoint (a DATA
    // upload, never a script) and the Sentry ingest are the only third parties, and nothing else.
    connectTokens = ["'self'", ctx.hosts.cloudinaryUpload, ctx.hosts.sentryIngest];
  } else if (checkout) {
    // §1.3: 'self' only, plus the Sentry ingest (the error reporter runs on checkout too). NO
    // PostHog, no analytics of any kind — the exfiltration cap that matters.
    connectTokens = ["'self'", ctx.hosts.sentryIngest];
  } else {
    connectTokens = ["'self'", ctx.hosts.posthog, ctx.hosts.sentryIngest];
  }
  const connectSrc = directive('connect-src', connectTokens);

  // --- img-src / media-src: Cloudinary delivery on the public origin only --------------------
  const imgSrc = directive('img-src', ["'self'", 'data:', admin ? null : ctx.hosts.cloudinaryDelivery]);
  const mediaSrc = directive('media-src', ["'self'", admin ? null : ctx.hosts.cloudinaryDelivery]);

  // --- form-action: 'self', plus the active gateway's hosted origin (§1.3). Null in M1 -------
  const formAction = directive('form-action', ["'self'", ...(ctx.activeGateway?.formAction ?? [])]);

  const directives: string[] = [
    "default-src 'none'",
    scriptSrc,
    styleSrc,
    imgSrc,
    "font-src 'self'",
    connectSrc,
    mediaSrc,
    "worker-src 'self'",
    "manifest-src 'self'",
    // Hosted checkout is a 303 REDIRECT, not an iframe (§1.3): nothing is ever framed on either
    // origin, so `frame-src 'none'` everywhere. `frame-ancestors 'none'` stops US being framed.
    "frame-src 'none'",
    "base-uri 'none'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    formAction,
    'report-to csp',
  ];

  // `upgrade-insecure-requests` is IGNORED (and warned about) in a report-only policy, so it goes in
  // the enforcing header only. Placed before the Trusted-Types directives to keep a stable order.
  if (!ctx.reportOnly) directives.push('upgrade-insecure-requests');

  // Trusted Types. Enforcing everywhere unless an A-T-08 exception has moved `require-trusted-
  // types-for` to the report-only header for this origin/path (then it appears ONLY when reportOnly).
  // DEV ONLY: dropped entirely — Next's dev server assigns `innerHTML` and creates its own TT
  // policies (Turbopack/React-refresh) that the enforcing directive + the `default nextjs` allow-list
  // would refuse, blanking the page. Production and test are unchanged (`ctx.dev` is falsy there).
  if (ctx.dev !== true) {
    const ttInThisHeader = trustedTypesEnforced(ctx) || ctx.reportOnly;
    if (ttInThisHeader) directives.push("require-trusted-types-for 'script'");
    // The policy allow-list is present in both headers regardless: it only ever RESTRICTS which
    // policies may be created, so naming it in the report-only header too costs nothing.
    directives.push(`trusted-types ${TRUSTED_TYPES_POLICIES}`);
  }

  return directives.join('; ');
}

// ---------------------------------------------------------------------------------------------
// the full §19.8.3 header table
// ---------------------------------------------------------------------------------------------

/**
 * The complete security-header map for one response, keyed lower-case so two maps are comparable
 * byte for byte (the `SEC-213` frozen-404 diff). Includes the enforcing CSP AND the report-only CSP
 * (§19.6.3: "runs alongside the enforcing policy at all times").
 *
 * The CONDITIONAL rows (§19.8.3) are encoded explicitly, never asserted as one value everywhere:
 * `X-Robots-Tag`, `Cache-Control` and the `cross-origin` `CORP` appear only where the table lists
 * them. There is NO `X-Powered-By` and NO `Access-Control-Allow-Origin`, on any response, ever.
 *
 * NB the console adds one origin-specific touch on top of this (a `no-referrer` `Referrer-Policy` on
 * its sign-in-ceremony paths, `SEC-265`) — a two-line override in the console's own wrapper, not a
 * fork of the policy. The generic table below emits `strict-origin-when-cross-origin`, §19.8.3's value.
 */
export function buildSecurityHeaders(ctx: CspContext): Record<string, string> {
  const headers: Record<string, string> = {
    'content-security-policy': buildCsp({ ...ctx, reportOnly: false }),
    'content-security-policy-report-only': buildCsp({ ...ctx, reportOnly: true }),
    'strict-transport-security': HSTS_VALUE,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    // Legacy clickjacking cover; `frame-ancestors 'none'` in the CSP is authoritative (§19.6.7).
    'x-frame-options': 'DENY',
    'permissions-policy': PERMISSIONS_POLICY_VALUE,
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-resource-policy': isPublicMedia(ctx) ? 'cross-origin' : 'same-origin',
    // §19.8.3 [ASSUMPTION]. Hosted checkout is a redirect, not an embedded gateway iframe, so
    // `credentialless` breaks no hand-off and is kept on `/checkout/*` too — no COEP exception taken.
    'cross-origin-embedder-policy': 'credentialless',
    'reporting-endpoints': REPORTING_ENDPOINTS_VALUE,
  };

  if (isNoindex(ctx)) headers['x-robots-tag'] = 'noindex, nofollow';
  if (isNoStore(ctx)) headers['cache-control'] = 'private, no-store';

  return headers;
}
