import { FACET_VALUE_REGISTER } from '../catalog/facets';

/**
 * core/seo/params — THE parameter register and THE URL normaliser (phase 15a §2.1/§2.1.1;
 * PRD §17.1 SEO-02, §17.2.1, §17.2.2 CN-3, §17.8 PG-8).
 *
 * One pure function decides every 301 the site emits at the edge: host, protocol, path case,
 * the trailing slash, `?page=1`, `?currency=`, facet ordering and out-of-scope parameters —
 * ALL folded into a SINGLE hop. A chain of host-then-protocol-then-path redirects is exactly
 * the multi-hop failure CN-3 and SEO-02 exist to prevent.
 *
 * Framework-free by construction: no `next/*`, no `process.env`, no I/O. The production origin
 * arrives as an argument (`env.NEXT_PUBLIC_SITE_URL`, parsed once at boot in `@repo/env`) —
 * the same posture phase 7 used, and the reason this is unit-testable without a server.
 */

export type ParamTreatment =
  'FACET' | 'SORT' | 'PAGE' | 'QUERY' | 'VARIANT' | 'REF' | 'CURRENCY' | 'TRACKING';

/**
 * §17.2.1's table, as data. The facet names are READ FROM `FACET_VALUE_REGISTER` — the one
 * closed register phase 7A built — so a facet cannot exist in one table and not the other.
 *
 * Deviation from §17.2.1, recorded: the register in the tree carries twelve facet params, not
 * nine. `availability` (not `availability-type`) is §6.4.8's deliberate readability choice, and
 * `gifting` / `orientation` / `under-3` are DERIVED facets, not Tag types (phase 7A §2.2).
 * `price-min` / `price-max` are the range bounds behind `price-band`. All are facet-treated.
 */
const FACET_PARAM_NAMES: readonly string[] = [
  ...Object.keys(FACET_VALUE_REGISTER),
  'price-min',
  'price-max',
];

/** `utm_*` is open-ended by nature; the five named ones are here so the table is readable. */
const TRACKING_PARAM_NAMES: readonly string[] = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'gclid',
  'fbclid',
  'mc_cid',
  'igshid',
];

function buildRegister(): Readonly<Record<string, ParamTreatment>> {
  const register: Record<string, ParamTreatment> = {};
  for (const name of FACET_PARAM_NAMES) register[name] = 'FACET';
  for (const name of TRACKING_PARAM_NAMES) register[name] = 'TRACKING';
  register['sort'] = 'SORT';
  register['page'] = 'PAGE';
  register['q'] = 'QUERY';
  register['variant'] = 'VARIANT';
  register['ref'] = 'REF';
  register['currency'] = 'CURRENCY';
  return register;
}

/** §17.2.1: "a parameter not in this table may not be introduced without adding a row." */
export const PARAM_REGISTER: Readonly<Record<string, ParamTreatment>> = buildRegister();

/**
 * WHERE each treatment is legal. A parameter is only "known" IN CONTEXT: `?q=` is known on
 * `/search` and unknown on `/shop`; a facet is known on the PLP and the Collections and unknown
 * on a PDP — without this, `/products/x?colour-family=indigo` is an infinitely forkable,
 * noindex-able PDP (phase 15a §2.1 rule 2).
 *
 * The paths are matched against the ALREADY-NORMALISED (lowercased, slash-stripped) pathname.
 */
export const PARAM_SCOPE: Readonly<Record<ParamTreatment, readonly RegExp[]>> = {
  FACET: [/^\/shop(?:\/|$)/, /^\/collections\/[^/]+$/],
  SORT: [/^\/shop(?:\/|$)/, /^\/collections\/[^/]+$/],
  PAGE: [/^\/shop(?:\/|$)/, /^\/collections\/[^/]+$/, /^\/journal$/, /^\/search$/],
  QUERY: [/^\/search$/],
  VARIANT: [/^\/products\/[^/]+$/],
  // §17.2.1 scopes `?ref=` to the commission brief. The tree ALSO emits it on the contact page
  // (14f / FLOW-12.4 — `?ref={product-slug}` pre-fills the enquiry), and that link is live on
  // every PDP today, so the contact page is in scope. Recorded in the 15a report.
  REF: [/^\/pages\/contact$/, /^\/commissions\/request$/],
  // §17.2.1: `?currency=` is NEVER emitted and is stripped by a 301 wherever it appears.
  CURRENCY: [],
  // Never redirected on, never blocked: dropping a `utm_*` loses the attribution on a paid
  // click just as surely as redirecting on it would.
  TRACKING: [/^\//],
};

/**
 * The facet surfaces, where an unrecognised parameter or value RENDERS instead of redirecting.
 *
 * CANON CONFLICT, RESOLVED (recorded in the 15a report). Phase 15a §2.1 asks for a 301 on any
 * parameter name that is not in the register. PRD FLOW-02 A4/A5 — shipped and acceptance-tested
 * in phase 7E — requires `/shop?nonsense=1&colour-family=ochre` to return 200 and say "We
 * ignored one filter we don't recognise.", which a 301 would erase along with its evidence.
 * §17.2.1 mandates the strip-by-301 for `?currency=` only; nothing in the PRD mandates one for
 * an unknown name. The PRD outranks the phase prompt, so: on the facet surfaces an unknown or
 * out-of-scope parameter is dropped from the CANONICAL and kept in the URL; everywhere else it
 * is dropped by the 301 — which is where phase 15a's real worry (a forkable PDP) lives.
 */
const NOTICE_SURFACES: readonly RegExp[] = [/^\/shop(?:\/|$)/, /^\/collections\/[^/]+$/];

/** `?sort=featured` is the PLP default and is never a URL (phase 7D; §17.2.1 strips sort). */
const DEFAULT_SHOP_SORT = 'featured';

export function treatmentOf(name: string): ParamTreatment | undefined {
  if (name.startsWith('utm_')) return 'TRACKING';
  return PARAM_REGISTER[name];
}

function isInScope(treatment: ParamTreatment, pathname: string): boolean {
  return PARAM_SCOPE[treatment].some((pattern) => pattern.test(pathname));
}

function isNoticeSurface(pathname: string): boolean {
  return NOTICE_SURFACES.some((pattern) => pattern.test(pathname));
}

/**
 * Lowercase, trailing-slash-free (SEO-02). The root `/` keeps its slash — it has nothing else.
 * Percent-escapes are uppercased by `encodeURI` convention but their decoded value is what
 * matters here, so only the ASCII case of the path itself is normalised.
 */
export function normalisePathname(pathname: string): string {
  const withSlash = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const lowered = withSlash.toLowerCase();
  if (lowered === '/') return '/';
  return lowered.endsWith('/') ? lowered.replace(/\/+$/, '') : lowered;
}

/** A multi-value facet is ONE param with a sorted, deduplicated, comma-joined value list. */
export function normaliseFacetValue(value: string): string {
  const parts = value.split(',').filter((part) => part !== '');
  return [...new Set(parts)].sort().join(',');
}

/** A page value that is a real page number: `?page=abc` is malformed, not out of range. */
export function parsePageValue(value: string): number | null {
  if (!/^[1-9][0-9]{0,7}$/.test(value)) return null;
  return Number.parseInt(value, 10);
}

/**
 * The origin of an absolute URL, by string parsing — `core/` compiles with `lib: ["ES2022"]`
 * and no DOM or Node ambient types (canon §3/§8), so the platform `URL` class does not exist
 * here. `env.ts` already proves the shape with Zod at boot; the throw is unreachable defence.
 */
export function originOf(url: string): {
  readonly protocol: string;
  readonly host: string;
  readonly origin: string;
} {
  const match = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]+)/i.exec(url);
  if (match === null) throw new Error(`Not an absolute URL: ${url}`);
  const protocol = (match[1] ?? '').toLowerCase();
  const host = (match[2] ?? '').toLowerCase();
  return { protocol, host, origin: `${protocol}://${host}` };
}

export type KeptParam = { readonly name: string; readonly value: string };

/**
 * What the canonical query keeps, and in what order: every non-tracking parameter sorted
 * alphabetically by name, then the tracking parameters in arrival order. This is byte-for-byte
 * the order `parseFacets` emits (phase 7A), so the two can never disagree about a PLP URL.
 */
export function canonicalQueryOf(kept: readonly KeptParam[]): string {
  const ordered = [
    ...kept.filter((param) => treatmentOf(param.name) !== 'TRACKING').sort(compareByName),
    ...kept.filter((param) => treatmentOf(param.name) === 'TRACKING'),
  ];
  return ordered.map(encodeParam).join('&');
}

function compareByName(a: KeptParam, b: KeptParam): number {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

function encodeParam(param: KeptParam): string {
  const value = param.value
    .split(',')
    .map((part) => encodeURIComponent(part))
    .join(',');
  return `${encodeURIComponent(param.name)}=${value}`;
}

/**
 * A `URLSearchParams`, named STRUCTURALLY — core/ compiles without DOM or Node ambient types
 * (canon §3/§8), so the platform class cannot be named here. A real `URLSearchParams` satisfies
 * it, and so does anything else that iterates its pairs in order.
 */
export type QueryEntriesLike = { entries(): IterableIterator<[string, string]> };

/** The request's own host and protocol, plus the ONE production origin they must agree with. */
export type RequestOrigin = {
  readonly host: string;
  readonly protocol: 'http' | 'https';
  /** `env.NEXT_PUBLIC_SITE_URL` — core/ never reads env itself (canon §8, Env vars). */
  readonly siteUrl: string;
};

export type NormalisedUrl =
  { readonly kind: 'OK' } | { readonly kind: 'REDIRECT_301'; readonly location: string };

/**
 * Hosts that are deliberately NOT the production host and must be left alone: a host-normalising
 * 301 in dev makes the app unusable, and a preview deployment is a different host on purpose.
 */
function isDevelopmentOrPreviewHost(host: string): boolean {
  const name = host.split(':')[0] ?? '';
  return (
    name === 'localhost' ||
    name === '127.0.0.1' ||
    name === '[::1]' ||
    name.endsWith('.localhost') ||
    name.endsWith('.vercel.app')
  );
}

/**
 * `normaliseUrl(pathname, params, origin?)` — the single 301 decision (phase 15a §2.1/§2.1.1).
 *
 * Emits a 301 for, and only for: uppercase in the path; a trailing slash (except the root);
 * `?page=1` (PG-8); any `?currency=`; facet values that are unsorted, duplicated or empty
 * (CN-3); `?sort=featured` (the default is never a URL); an unknown or out-of-scope parameter
 * OFF the facet surfaces (see NOTICE_SURFACES); and — when `origin` is supplied — a wrong host
 * or protocol. It NEVER redirects on `utm_*`/`gclid`/`fbclid`/`mc_cid`/`igshid`, and it never
 * redirects on `?sort=`(non-default) or `?variant=` — those stay 200 and canonicalise away.
 *
 * Every violation is corrected in ONE `location`, and that location is itself a fixed point:
 * feeding it back in returns `{ kind: 'OK' }` (proven exhaustively in tests/core/seo/params).
 */
export function normaliseUrl(
  pathname: string,
  params: QueryEntriesLike,
  origin?: RequestOrigin,
): NormalisedUrl {
  const targetPath = normalisePathname(pathname);

  /**
   * A MANDATORY violation: the URL is wrong in a way the PRD names — the path case or the
   * trailing slash (SEO-02), `?page=1` (PG-8), `?currency=` (§17.2.1), a parameter that has no
   * business on this route, or the host/protocol. These always 301.
   */
  let needsRedirect = targetPath !== pathname;

  /**
   * A COSMETIC violation: the parameters are all legal but not yet in canonical form — order,
   * duplicates, unsorted multi-values, the default sort (CN-3). These 301 too — EXCEPT on a
   * notice surface where something was also dropped-but-tolerated, which is phase 7Ds shipped
   * rule: "a query that DROPPED anything is NOT redirected", because the 301 would carry the
   * dropped parameter away and FLOW-02 A4/A5s notice line is built on that evidence. The next
   * click fixes the order anyway: every internal link is built canonically.
   */
  let needsCosmeticFix = false;
  let droppedButTolerated = false;

  const kept: KeptParam[] = [];

  /**
   * A single-valued parameter that arrives twice is ONE parameter — the last value, exactly as
   * `parseFacets` reads it (`?page=2&page=3` is a request for page 3). The duplicate is a
   * violation in its own right, so the canonical form is reached by a 301.
   */
  const keepSingle = (name: string, value: string): void => {
    const existing = kept.find((param) => param.name === name);
    if (existing === undefined) {
      kept.push({ name, value });
      return;
    }
    needsCosmeticFix = true;
    kept[kept.indexOf(existing)] = { name, value };
  };

  for (const [rawName, rawValue] of params.entries()) {
    const treatment = treatmentOf(rawName);

    // Unknown name, out-of-scope name, or `?currency=` — dropped from the canonical. On the
    // facet surfaces the URL still RENDERS (FLOW-02 A4/A5); elsewhere the 301 removes it.
    if (treatment === undefined || treatment === 'CURRENCY' || !isInScope(treatment, targetPath)) {
      if (treatment === 'CURRENCY' || !isNoticeSurface(targetPath)) needsRedirect = true;
      else droppedButTolerated = true;
      continue;
    }

    if (treatment === 'PAGE') {
      // PG-8: there is exactly one URL for the first page.
      if (rawValue === '1') {
        needsRedirect = true;
        continue;
      }
      keepSingle(rawName, rawValue);
      continue;
    }

    if (treatment === 'SORT') {
      // The PLP default sort is never a URL (phase 7D: selecting "Featured" 301s the param off).
      if (rawValue === DEFAULT_SHOP_SORT || rawValue === '') {
        needsCosmeticFix = true;
        continue;
      }
      keepSingle(rawName, rawValue);
      continue;
    }

    if (treatment === 'FACET') {
      // CN-3: values sorted, deduplicated; an empty list is no filter at all. A REPEATED param
      // name (`?a=x&a=y`) is one param with a merged value list, exactly as `parseFacets` reads
      // it — otherwise `?a=x&a=x` would be a distinct, self-consistent, forkable URL.
      const existing = kept.find((param) => param.name === rawName);
      const merged = normaliseFacetValue(
        existing === undefined ? rawValue : `${existing.value},${rawValue}`,
      );
      if (merged === '') {
        needsCosmeticFix = true;
        continue;
      }
      if (existing !== undefined) {
        needsCosmeticFix = true;
        kept[kept.indexOf(existing)] = { name: rawName, value: merged };
        continue;
      }
      if (merged !== rawValue) needsCosmeticFix = true;
      kept.push({ name: rawName, value: merged });
      continue;
    }

    // QUERY, VARIANT and REF are single-valued. TRACKING is kept verbatim, in arrival order,
    // and is carried THROUGH a 301 it did not cause (phase 15a §2.1 rule 3) — it is never
    // deduplicated, because a rewritten tracking string is a changed tracking string.
    if (treatment === 'TRACKING') kept.push({ name: rawName, value: rawValue });
    else keepSingle(rawName, rawValue);
  }

  // CN-3: the kept parameters must ALREADY be in canonical order. Comparing the arrival order
  // against the canonical order in the SAME serialisation space is what makes the destination a
  // fixed point (the phase-7D trap: comparing against raw bytes 301s a comma-carrying URL to
  // itself forever). Parameters that were dropped-but-tolerated are absent from both sides, so
  // they can never trigger this branch.
  const canonicalQuery = canonicalQueryOf(kept);
  const arrivalQuery = kept.map(encodeParam).join('&');
  if (canonicalQuery !== arrivalQuery) needsCosmeticFix = true;

  const originFix = origin === undefined ? null : resolveOrigin(origin);
  if (originFix !== null && originFix.needsRedirect) needsRedirect = true;

  if (needsCosmeticFix && !droppedButTolerated) needsRedirect = true;
  if (!needsRedirect) return { kind: 'OK' };

  // The location is ABSOLUTE only when the host or the protocol is actually being corrected,
  // and then it is always the configured production origin — never the request's own. A
  // path-only fix stays path-relative, so a forged `Host:` header can never turn a
  // canonicalisation 301 into an open redirect.
  const prefix = originFix !== null && originFix.needsRedirect ? originFix.origin : '';
  const search = canonicalQuery === '' ? '' : `?${canonicalQuery}`;
  return { kind: 'REDIRECT_301', location: `${prefix}${targetPath}${search}` };
}

function resolveOrigin(origin: RequestOrigin): { origin: string; needsRedirect: boolean } {
  const site = originOf(origin.siteUrl);
  const canonicalProtocol = site.protocol;

  // A dev or preview host is left ENTIRELY alone — host and protocol both. An apex → www 301
  // that fired on localhost would make the app unusable, and there is no TLS on a dev host to
  // redirect to either, so "normalise the protocol, leave the host" cannot be honoured here
  // without breaking the same rule it sits beside. The path and the params are still normalised.
  if (isDevelopmentOrPreviewHost(origin.host)) {
    return { origin: `${origin.protocol}://${origin.host}`, needsRedirect: false };
  }

  return {
    origin: `${canonicalProtocol}://${site.host}`,
    needsRedirect: site.host !== origin.host || canonicalProtocol !== origin.protocol,
  };
}
