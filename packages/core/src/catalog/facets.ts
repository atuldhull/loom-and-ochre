import { z } from 'zod';

import type { DropReason, FacetParam, FacetSelection, SortKey } from './types';
import { parseSortKey } from './sort';

/**
 * core/catalog/facets — the closed facet param register and the URL canonicaliser
 * (phase 7A §2.2; PRD §6.4.8, §17.2.1/§17.2.2 CN-3, FLOW-02 A4/A5).
 *
 * §17.2.1: "a parameter not in this table may not be introduced." The register below is that
 * table for the PLP. Values come verbatim from AMENDMENT-02 §3 (which supersedes canon §4.2
 * on catalogue content) — slugs only; UI labels live on the Tag rows and are the
 * repository's to read (7B), never duplicated here.
 */

// The seven facet params that ARE Tag types (canon §4.2 / AMENDMENT-02 §3, closed lists).
const MATERIAL_VALUES = [
  'natural-pigment',
  'poster-colour',
  'acrylic-paint',
  'ink',
  'handmade-paper',
  'canvas',
  'cotton-cloth',
  'silk',
  'archival-print-paper',
] as const;

const TECHNIQUE_VALUES = [
  'hand-painted',
  'kachni-line-work',
  'bharni-colour-fill',
  'godna-dot-work',
  'gond-dot-and-dash',
  'kalam-pen-work',
  'natural-dyeing',
  'giclee-print',
] as const;

const COLOUR_FAMILY_VALUES = [
  'ivory',
  'ochre',
  'terracotta',
  'vermilion',
  'indigo',
  'forest-green',
  'mustard',
  'charcoal',
  'monochrome',
  'multicolour',
] as const;

const ROOM_VALUES = [
  'living-room',
  'bedroom',
  'hallway',
  'study',
  'kitchen-dining',
  'pooja-room',
  'office-reception',
] as const;

const OCCASION_VALUES = [
  'housewarming',
  'wedding',
  'diwali',
  'anniversary',
  'birthday',
  'corporate-gifting',
  'just-because',
] as const;

const SIZE_CLASS_VALUES = ['mini', 'small', 'medium', 'large', 'statement'] as const;

// AMENDMENT-02 §3's care list. The withdrawn under-3 care tag exists NOWHERE in core/ —
// TSG-03 replaced it with the derived predicate below.
const CARE_VALUES = [
  'keep-out-of-direct-sun',
  'dust-gently',
  'avoid-damp-walls',
  'frame-under-glass',
  'roll-do-not-fold',
] as const;

// The `availability-type` Tag's values, on the short param name `availability`
// (phase 7A resolution (a): §6.4.8's "deliberate readability choice" wins over §17.2.1).
const AVAILABILITY_VALUES = [
  'one-of-a-kind',
  'limited-stock',
  'made-to-order',
  'pre-order',
  'sold-archived',
] as const;

// AMENDMENT-02 §3's re-cut INR bands, derived per display currency (never hand-set).
const PRICE_BAND_VALUES = [
  'under-3000',
  '3000-7500',
  '7500-15000',
  '15000-30000',
  '30000-60000',
  'above-60000',
  // US-facing launch: USD bands, derived from the USD price (db/catalogue/load.ts).
  'usd-under-250',
  'usd-250-500',
  'usd-500-1000',
  'usd-1000-2500',
  'usd-above-2500',
] as const;

/** The price bands that belong to one display currency — USD bands for USD, the INR set otherwise. */
export function priceBandsFor(currency: string): readonly string[] {
  return currency === 'USD'
    ? PRICE_BAND_VALUES.filter((band) => band.startsWith('usd-'))
    : PRICE_BAND_VALUES.filter((band) => !band.startsWith('usd-'));
}

// Derived facets — computed from Product columns, never a tenth Tag type (phase 7A §2.2).
const GIFTING_VALUES = ['gift-ready'] as const; // from products.isGiftable
const ORIENTATION_VALUES = ['landscape', 'portrait', 'square'] as const; // from dimensionsMmJson
const UNDER_3_VALUES = ['true'] as const; // TSG-03 — see isUnder3Safe below

/** The closed register: every multi-value facet param and its closed value list. */
export const FACET_VALUE_REGISTER: Readonly<Record<FacetParam, readonly string[]>> = {
  material: MATERIAL_VALUES,
  technique: TECHNIQUE_VALUES,
  'colour-family': COLOUR_FAMILY_VALUES,
  room: ROOM_VALUES,
  occasion: OCCASION_VALUES,
  'size-class': SIZE_CLASS_VALUES,
  care: CARE_VALUES,
  availability: AVAILABILITY_VALUES,
  'price-band': PRICE_BAND_VALUES,
  gifting: GIFTING_VALUES,
  orientation: ORIENTATION_VALUES,
  'under-3': UNDER_3_VALUES,
};

const FACET_PARAMS = Object.keys(FACET_VALUE_REGISTER) as readonly FacetParam[];

function isFacetParam(name: string): name is FacetParam {
  return (FACET_PARAMS as readonly string[]).includes(name);
}

/**
 * Pass-through params (§17.2.1): they survive UNCHANGED, appended after the sorted facet
 * params, appear in no canonical link and no internal link (7D's concern), never count
 * toward the 8-value cap and never set `dropped`.
 */
const PASS_THROUGH_EXACT: ReadonlySet<string> = new Set([
  'gclid',
  'fbclid',
  'mc_cid',
  'igshid',
  'ref',
]);

/**
 * Exported for 7D (phase 7D §2.1): `utm_*`, `gclid`, `fbclid`, `mc_cid`, `igshid` and `ref`
 * survive a CN-3 301 unchanged but may appear in NO canonical link and NO internal link —
 * ever. The internal-link builders (pagination hrefs, the sort form) strip by THIS predicate;
 * duplicating the register in the app would drift.
 */
export function isPassThroughParam(name: string): boolean {
  return name.startsWith('utm_') || PASS_THROUGH_EXACT.has(name);
}

/** FLOW-02 A5 — a real rule, not an invention: at most 8 active facet values total. */
export const FACET_VALUE_CAP = 8;

/**
 * TSG-03 (canon §4.5) — THE SAFETY PREDICATE. The under-3 warning is DERIVED from
 * `ageSuitabilityMonths < 36 OR hasLoosePartsDeclaration = true`; it "may never depend on
 * whether someone remembered to tick a box", so this function never reads a Tag of any kind.
 * PRD §6.4.1 still derives the facet from a withdrawn care tag — that text is stale and
 * canon wins (phase 7A resolution (i)). The facts live on the 1:1 `ProductToySafety` table
 * (phase 35a moved them off `Product`); the PRD names supersede phase 4's wrong ones.
 *
 * `?under-3=true` selects Products where this returns true. A null `ageSuitabilityMonths`
 * NEVER passes: unrecorded is not "safe" — it is unpublishable for a toy (TSG-02, a later
 * phase). Dormant at launch (AMENDMENT-02: no `toys` leaves), built anyway — it reactivates
 * automatically the day a `toys` leaf returns. Do not "clean it up".
 *
 * 7B's SQL and any UI copy must share THIS definition — export it, never re-derive it.
 */
export function isUnder3Safe(p: {
  readonly ageSuitabilityMonths: number | null;
  readonly hasLoosePartsDeclaration: boolean;
}): boolean {
  if (p.ageSuitabilityMonths === null) return false;
  return !(p.ageSuitabilityMonths < 36 || p.hasLoosePartsDeclaration === true);
}

export type Orientation = 'landscape' | 'portrait' | 'square';

/**
 * THE orientation rule (phase 7A §2.2, exported by 7B as the shared definition — the 7A
 * hand-off pinned that no exported function existed yet): derived from the DEFAULT variant's
 * `dimensionsMmJson`, never a Tag (PRD §6.4.1 — "Orientation is derived, not a Tag").
 *
 * `±5 % of w≈h ⇒ square`: the smaller side within 5 % of the larger reads as square
 * (600×590 is square; 600×400 is landscape; 400×600 is portrait). Wider-than-tall is
 * landscape, taller-than-wide is portrait. 7B's SQL implements EXACTLY this expression —
 * if one changes, both change.
 */
export function orientationOf(dims: { readonly w: number; readonly h: number }): Orientation {
  const larger = Math.max(dims.w, dims.h);
  const smaller = Math.min(dims.w, dims.h);
  // Total on degenerate input (0×0 or negative — DB rows never carry these): equal sides
  // are square, and the 5% band is measured against the larger side.
  if (larger - smaller <= 0.05 * larger) return 'square';
  return dims.w > dims.h ? 'landscape' : 'portrait';
}

/**
 * DM-01: major → minor happens here, in core/, once. All four v1 currencies (INR/USD/GBP/EUR)
 * have exponent 2, so the factor is exactly 100n (phase 7A §2.2). Minor units never appear
 * in a URL; a URL's `price-min`/`price-max` are major-unit integers in the display currency.
 */
export function priceMajorToMinor(major: number): bigint {
  return BigInt(major) * 100n;
}

/**
 * The URL price bound: a major-unit non-negative integer, at most 8 digits (phase 7A §2.2's
 * Zod shape, verbatim). A float, a negative, NaN or a 10-digit number is a DROPPED value,
 * never a 400 and never a throw.
 */
const PriceBoundSchema = z.coerce.number().int().nonnegative().max(99_999_999);

/** Pagination: 1-based positive integer. `?page=1` is never emitted (PRD §6.4.8). */
const PageSchema = z.coerce.number().int().min(1).max(99_999_999);

export type ParsedFacets = {
  readonly facets: FacetSelection;
  readonly sort: SortKey;
  readonly page: number;
  readonly dropped: readonly DropReason[];
  /**
   * The canonical query string (no leading `?`, '' when empty): facet params + `page` +
   * `sort` sorted alphabetically by name, values sorted alphabetically within a param,
   * pass-throughs trailing in arrival order. This is the string 7D's CN-3 301 redirects to
   * and the `routeKey` 7C/7D key sessionStorage on. Pure: same input, same output, always.
   */
  readonly canonicalQuery: string;
};

/**
 * A `URLSearchParams`, named STRUCTURALLY: core/ compiles with `lib: ["ES2022"]` and no DOM
 * or Node ambient types (framework-free, canon §3/§8), so the platform class cannot be
 * named here — but anything with its `entries()` shape is accepted, which a real
 * `URLSearchParams` satisfies.
 */
export type QueryEntriesLike = {
  entries(): IterableIterator<[string, string]>;
};

/**
 * Everything `parseFacets` accepts: a raw query string, a `URLSearchParams`(-like), or the
 * App-Router `searchParams` record. The record's values are typed `unknown` on purpose —
 * a route's input is a forged payload until proven otherwise (_context.md §6 #12), and this
 * parser is TOTAL: it never throws (phase 7A AC 7 — a crawler cannot 500 the PLP).
 */
export type RawSearchParams = string | QueryEntriesLike | Readonly<Record<string, unknown>>;

/** A hostile input can be arbitrarily long; clamp what we even look at (defence in depth). */
const MAX_PAIRS = 256;
const MAX_VALUE_LENGTH = 2_048;

/** `decodeURIComponent`, total: a malformed %-sequence keeps its raw text, never throws. */
function safeDecode(part: string): string {
  try {
    return decodeURIComponent(part.replace(/\+/g, ' '));
  } catch {
    return part;
  }
}

function isQueryEntriesLike(input: RawSearchParams): input is QueryEntriesLike {
  return (
    typeof input === 'object' &&
    input !== null &&
    typeof (input as QueryEntriesLike).entries === 'function'
  );
}

function collectPairs(input: RawSearchParams): readonly (readonly [string, string])[] {
  const pairs: (readonly [string, string])[] = [];
  const push = (key: string, value: string): void => {
    if (pairs.length < MAX_PAIRS) pairs.push([key, value.slice(0, MAX_VALUE_LENGTH)]);
  };

  if (typeof input === 'string') {
    const query = input.startsWith('?') ? input.slice(1) : input;
    for (const segment of query.split('&')) {
      if (segment === '') continue;
      const eq = segment.indexOf('=');
      const key = eq === -1 ? segment : segment.slice(0, eq);
      const value = eq === -1 ? '' : segment.slice(eq + 1);
      push(safeDecode(key), safeDecode(value));
    }
    return pairs;
  }

  if (isQueryEntriesLike(input)) {
    // Totality even against a forged object whose `entries` throws mid-iteration: keep what
    // was read, never propagate (AC 7 — a crawler cannot 500 the PLP).
    try {
      for (const [key, value] of input.entries()) {
        if (typeof key === 'string' && typeof value === 'string') push(key, value);
      }
    } catch {
      // swallow — the surviving pairs are the input
    }
    return pairs;
  }

  for (const [key, raw] of Object.entries(input)) {
    if (typeof raw === 'string') push(key, raw);
    else if (Array.isArray(raw)) {
      for (const item of raw as readonly unknown[]) {
        if (typeof item === 'string') push(key, item);
        else push(key, ''); // a non-string element is a forged shape; '' can never validate
      }
    } else if (raw !== undefined) {
      push(key, ''); // null / number / object / function — forged; '' never validates
    }
  }
  return pairs;
}

/** Uniqued, alphabetically sorted, ASCII code-unit order — deterministic, locale-free. */
function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort();
}

/**
 * `parseFacets(searchParams)` — PRD §6.4.8 + §17.2.2 CN-3, in one total, pure function.
 *
 * - unknown param dropped; unknown value for a known param dropped; repeats deduplicated;
 * - params and values canonically sorted alphabetically;
 * - the 8-value cap keeps exactly the first 8 in canonical order (FLOW-02 A5);
 * - `?page=1` and `?sort=featured` never emitted; `?currency=` always stripped (§17.2.1);
 * - a valid `price-min`/`price-max` overrides `price-band` and removes it from the canonical
 *   query, so the two can never disagree;
 * - pass-throughs survive unchanged, after the sorted params, outside the cap and `dropped`.
 */
export function parseFacets(searchParams: RawSearchParams): ParsedFacets {
  const dropped: DropReason[] = [];
  const passThroughs: (readonly [string, string])[] = [];
  const rawByParam = new Map<FacetParam, string[]>();
  let priceMinMajor: number | null = null;
  let priceMaxMajor: number | null = null;
  let sort: SortKey = 'featured';
  let page = 1;

  for (const [key, value] of collectPairs(searchParams)) {
    if (isPassThroughParam(key)) {
      passThroughs.push([key, value]);
      continue;
    }

    if (key === 'sort') {
      const parsed = parseSortKey(value);
      if (parsed === null) {
        // `relevance` (search-only, phase 11) and `curated` (Collections-only, phase 13)
        // land here too — an unknown sort value falls back to `featured` (resolution (d)).
        dropped.push({ param: 'sort', value, code: 'UNKNOWN_VALUE' });
      } else {
        sort = parsed;
      }
      continue;
    }

    if (key === 'page') {
      const parsed = PageSchema.safeParse(value.trim() === '' ? Number.NaN : value);
      if (parsed.success) page = parsed.data;
      else dropped.push({ param: 'page', value, code: 'MALFORMED_VALUE' });
      continue;
    }

    if (key === 'price-min' || key === 'price-max') {
      const parsed = PriceBoundSchema.safeParse(value.trim() === '' ? Number.NaN : value);
      if (!parsed.success) {
        dropped.push({ param: key, value, code: 'MALFORMED_VALUE' });
      } else if (key === 'price-min') {
        priceMinMajor = parsed.data;
      } else {
        priceMaxMajor = parsed.data;
      }
      continue;
    }

    if (!isFacetParam(key)) {
      // `currency` lands here by design: it is never a URL (§17.2.1) — stripped like any
      // unknown param, and 7D's 301 re-emits the canonical without it.
      dropped.push({ param: key, value, code: 'UNKNOWN_PARAM' });
      continue;
    }

    // Multi-select is comma-separated (§6.4.8); repeats of the param itself also merge.
    const known = FACET_VALUE_REGISTER[key];
    const bucket = rawByParam.get(key) ?? [];
    for (const candidate of value.split(',')) {
      if (candidate === '') continue; // `?material=` / a stray comma — nothing to validate
      if (known.includes(candidate)) bucket.push(candidate);
      else dropped.push({ param: key, value: candidate, code: 'UNKNOWN_VALUE' });
    }
    if (bucket.length > 0) rawByParam.set(key, bucket);
  }

  // price-min > price-max ⇒ drop BOTH (phase 7A §2.2) — a range that excludes everything
  // is a forged or broken link, not a filter.
  if (priceMinMajor !== null && priceMaxMajor !== null && priceMinMajor > priceMaxMajor) {
    dropped.push({
      param: 'price-min',
      value: String(priceMinMajor),
      code: 'PRICE_RANGE_INVERTED',
    });
    dropped.push({
      param: 'price-max',
      value: String(priceMaxMajor),
      code: 'PRICE_RANGE_INVERTED',
    });
    priceMinMajor = null;
    priceMaxMajor = null;
  }

  // A valid range overrides `price-band` — ignored for filtering AND dropped from the
  // canonical query, so the two can never disagree (phase 7A §2.2).
  if (priceMinMajor !== null || priceMaxMajor !== null) {
    for (const band of rawByParam.get('price-band') ?? []) {
      dropped.push({ param: 'price-band', value: band, code: 'PRICE_BAND_OVERRIDDEN' });
    }
    rawByParam.delete('price-band');
  }

  // The canonical walk: params alphabetically, values alphabetically within each — then the
  // first 8 values survive and the remainder is dropped (FLOW-02 A5, deterministic).
  // `price-min`/`price-max` are facet values too and sit at their alphabetical positions.
  type Countable =
    | { readonly kind: 'value'; readonly param: FacetParam; readonly value: string }
    | { readonly kind: 'price-min' }
    | { readonly kind: 'price-max' };

  const walk: { readonly param: string; readonly entry: Countable }[] = [];
  for (const param of sortedUnique([...rawByParam.keys()])) {
    const facetParam = param as FacetParam;
    for (const value of sortedUnique(rawByParam.get(facetParam) ?? [])) {
      walk.push({ param, entry: { kind: 'value', param: facetParam, value } });
    }
  }
  if (priceMinMajor !== null) walk.push({ param: 'price-min', entry: { kind: 'price-min' } });
  if (priceMaxMajor !== null) walk.push({ param: 'price-max', entry: { kind: 'price-max' } });
  walk.sort((a, b) => (a.param < b.param ? -1 : a.param > b.param ? 1 : 0));

  const values: Partial<Record<FacetParam, string[]>> = {};
  let keptMinMajor: number | null = null;
  let keptMaxMajor: number | null = null;
  walk.forEach(({ entry }, index) => {
    if (index >= FACET_VALUE_CAP) {
      if (entry.kind === 'value') {
        dropped.push({ param: entry.param, value: entry.value, code: 'FACET_CAP_EXCEEDED' });
      } else if (entry.kind === 'price-min') {
        dropped.push({
          param: 'price-min',
          value: String(priceMinMajor),
          code: 'FACET_CAP_EXCEEDED',
        });
      } else {
        dropped.push({
          param: 'price-max',
          value: String(priceMaxMajor),
          code: 'FACET_CAP_EXCEEDED',
        });
      }
      return;
    }
    if (entry.kind === 'value') (values[entry.param] ??= []).push(entry.value);
    else if (entry.kind === 'price-min') keptMinMajor = priceMinMajor;
    else keptMaxMajor = priceMaxMajor;
  });

  const facets: FacetSelection = {
    values,
    priceMinMinor: keptMinMajor === null ? null : priceMajorToMinor(keptMinMajor),
    priceMaxMinor: keptMaxMajor === null ? null : priceMajorToMinor(keptMaxMajor),
  };

  // The canonical query: every canonical param (facets, page, sort) alphabetically by name,
  // then the pass-throughs, unchanged, in arrival order (§17.2.1).
  const canonicalParams: (readonly [string, string])[] = [];
  for (const param of Object.keys(values).sort()) {
    const kept = values[param as FacetParam];
    if (kept !== undefined && kept.length > 0) canonicalParams.push([param, kept.join(',')]);
  }
  if (keptMinMajor !== null) canonicalParams.push(['price-min', String(keptMinMajor)]);
  if (keptMaxMajor !== null) canonicalParams.push(['price-max', String(keptMaxMajor)]);
  if (page > 1) canonicalParams.push(['page', String(page)]);
  if (sort !== 'featured') canonicalParams.push(['sort', sort]);
  canonicalParams.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  const encode = ([key, value]: readonly [string, string]): string =>
    `${encodeURIComponent(key)}=${value
      .split(',')
      .map((part) => encodeURIComponent(part))
      .join(',')}`;

  const canonicalQuery = [...canonicalParams.map(encode), ...passThroughs.map(encode)].join('&');

  return { facets, sort, page, dropped, canonicalQuery };
}
