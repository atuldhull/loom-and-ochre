import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/**
 * THE DEAD-LINK GATE (phase 14g §3.2 — RELEASE-PLAN deviation D1).
 *
 * Every internal link the storefront renders must resolve to a route that EXISTS ON DISK. This
 * is the check that would have caught all of 14g §2.3 automatically: the header's `/commissions`,
 * the menu sheet's `/account` and `/wishlist`, the footer's `/trade`, the home process module's
 * `/pages/process`, the GPSR section's `/waitlist`, the studio page's `/commissions/request`, and
 * — sharpest of all — the 404 page's own recovery link to `/commissions`, which made the way out
 * of the error the error.
 *
 * It is framework-free and file-system-driven on purpose: it reads the App Router tree the way
 * Next.js does (route groups `(x)` disappear, `[slug]` matches one segment, `[...rest]` matches
 * the tail) and never needs a running server, a build or a database.
 *
 * TWO INDEPENDENT PARTS, because either one alone has a hole:
 *   A. Every literal `href` in the scanned sources resolves to a real route.
 *   B. No KNOWN-DEAD M1 route appears as a string literal anywhere in them — this catches the
 *      links (A) cannot see: a path built in a helper, a constant, or an interpolated template.
 *
 * The one exemption is stated, narrow and self-policing: `quantity-stepper.tsx` carries a
 * `/trade` link and is DELIBERATELY not rendered anywhere in M1 (phase 17 revives it with the
 * cart). The gate proves that claim — `assertExemptComponentsAreUnrendered` fails if anything
 * starts rendering `<QuantityStepper`. An exemption nobody can check is just a hole with a name.
 */

// ── What M1 does not have ────────────────────────────────────────────────────────────────────

/**
 * The known-dead routes from `RELEASE-PLAN.md` §Deviations D1, with the phase that builds each.
 * A link to any of these is a lie told to a visitor; `robots.ts` disallowing them is
 * corroboration that they are planned, not a substitute for not linking to them.
 */
export type DeadRoute = {
  readonly path: string;
  readonly owner: string;
  /**
   * `true` ⇒ only this exact path is dead. `/collections` is the case: the INDEX does not
   * exist, but `/collections/the-sold-archive` is a real, rendered route.
   */
  readonly exactOnly?: boolean;
};

export const KNOWN_DEAD_ROUTES: readonly DeadRoute[] = [
  { path: '/cart', owner: 'phase 17 (M2)' },
  { path: '/checkout', owner: 'phase 17 (M2)' },
  { path: '/commissions', owner: 'phase 43 (M4)' },
  { path: '/trade', owner: 'phase 43 (M4)' },
  { path: '/waitlist', owner: 'phase 41 (M4)' },
  { path: '/wishlist', owner: 'phase 41 (M4)' },
  { path: '/account', owner: 'M4' },
  { path: '/search', owner: 'phase 11 (M3)' },
  { path: '/orders', owner: 'phase 28 (order status)' },
  {
    path: '/collections',
    owner: 'no index route exists — only /collections/[slug]',
    exactOnly: true,
  },
];

/**
 * Files that legitimately contain a dead route and are NOT rendered in M1. Each entry names the
 * component whose absence from the render tree makes the exemption true; the gate verifies it.
 */
export const UNRENDERED_EXEMPTIONS: readonly {
  readonly file: string;
  readonly component: string;
}[] = [{ file: 'packages/ui/src/pdp/quantity-stepper.tsx', component: 'QuantityStepper' }];

/**
 * Files that must NAME a dead route without linking to it.
 *
 * EMPTY SINCE PHASE 15a, and that is an improvement, not an oversight: the `Disallow` list that
 * must name `/cart`, `/checkout`, `/account`, `/orders/` and `/wishlist` now lives in
 * `packages/core/src/seo/robots.ts`, which this gate does not scan (it scans what RENDERS —
 * the storefront, the design system and the seeded copy). `app/(storefront)/robots.txt/route.ts`
 * imports that list and contains no path literal of its own, so it needs no exemption at all.
 * An exemption nobody needs is one nobody can hide behind.
 */
export const LITERAL_EXEMPT_FILES: readonly string[] = [];

// ── The route inventory, read from the App Router tree ────────────────────────────────────────

type RouteSegment =
  | { readonly kind: 'static'; readonly value: string }
  | { readonly kind: 'one' }
  | { readonly kind: 'rest' };

export type Route = { readonly pattern: string; readonly segments: readonly RouteSegment[] };

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function walk(dir: string, onFile: (path: string) => void): void {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.next') continue;
    const path = join(dir, entry);
    if (isDirectory(path)) walk(path, onFile);
    else onFile(path);
  }
}

/** Reads `appDir` and returns every routable path, the way Next.js resolves the folder names. */
export function collectRoutes(appDir: string): readonly Route[] {
  const routes: Route[] = [];
  walk(appDir, (path) => {
    const base = path.slice(path.lastIndexOf(sep) + 1);
    if (base !== 'page.tsx' && base !== 'page.ts' && base !== 'route.ts' && base !== 'route.tsx') {
      return;
    }
    const dirParts = relative(appDir, path).split(sep).slice(0, -1);
    const segments: RouteSegment[] = [];
    for (const part of dirParts) {
      // Route groups `(storefront)` and parallel slots `@modal` are organisational, not URL.
      if (part.startsWith('(') || part.startsWith('@')) continue;
      if (part.startsWith('[...') || part.startsWith('[[...')) segments.push({ kind: 'rest' });
      else if (part.startsWith('[')) segments.push({ kind: 'one' });
      else segments.push({ kind: 'static', value: part });
    }
    routes.push({
      pattern:
        '/' +
        segments
          .map((segment) =>
            segment.kind === 'static' ? segment.value : segment.kind === 'one' ? '[x]' : '[...x]',
          )
          .join('/'),
      segments,
    });
  });
  return routes;
}

/** `${…}` inside a template literal — an unknown segment; it may fill a dynamic slot. */
const UNKNOWN = '\u0001unknown';

export function routeExists(routes: readonly Route[], href: string): boolean {
  const path = href.split('?')[0]?.split('#')[0] ?? '';
  const parts = path.split('/').filter((part) => part !== '');
  return routes.some((route) => matches(route.segments, parts));
}

function matches(segments: readonly RouteSegment[], parts: readonly string[]): boolean {
  let index = 0;
  for (const segment of segments) {
    if (segment.kind === 'rest') return parts.length >= index; // a catch-all eats the tail
    const part = parts[index];
    if (part === undefined) return false;
    if (segment.kind === 'static' && part !== segment.value && part !== UNKNOWN) return false;
    index += 1;
  }
  return index === parts.length;
}

// ── The link inventory, read from the sources ─────────────────────────────────────────────────

export type FoundLink = { readonly file: string; readonly line: number; readonly href: string };

const SOURCE_EXTENSIONS = ['.ts', '.tsx'];

/**
 * Every internal link target written as a literal: `href="/x"`, `href={'/x'}`, `` href={`/x/${y}`} ``
 * and the seed pages' `{ text, href: '/x' }` shape. External, mail, tel, protocol-relative,
 * fragment-only and relative-query hrefs are not routes and are skipped.
 */
export function collectLinks(roots: readonly string[], repoRoot: string): readonly FoundLink[] {
  const found: FoundLink[] = [];
  const patterns = [
    /href=["'](\/[^"']*)["']/g,
    /href=\{\s*["'](\/[^"']*)["']\s*\}/g,
    /href=\{\s*`(\/[^`]*)`\s*\}/g,
    /href:\s*["'](\/[^"']*)["']/g,
  ];
  for (const root of roots) {
    if (!isDirectory(root)) continue;
    walk(root, (path) => {
      if (!SOURCE_EXTENSIONS.some((extension) => path.endsWith(extension))) return;
      const file = relative(repoRoot, path).split(sep).join('/');
      const lines = readFileSync(path, 'utf8').split('\n');
      lines.forEach((line, index) => {
        for (const pattern of patterns) {
          pattern.lastIndex = 0;
          let match = pattern.exec(line);
          while (match !== null) {
            const raw = match[1];
            if (raw !== undefined && !raw.startsWith('//')) {
              found.push({
                file,
                line: index + 1,
                href: raw.replace(/\$\{[^}]*\}/g, UNKNOWN),
              });
            }
            match = pattern.exec(line);
          }
        }
      });
    });
  }
  return found;
}

// ── The two verdicts ──────────────────────────────────────────────────────────────────────────

export type Violation = { readonly file: string; readonly line: number; readonly detail: string };

/** Part A — every rendered internal link resolves to a route on disk. */
export function findUnresolvableLinks(
  links: readonly FoundLink[],
  routes: readonly Route[],
): readonly Violation[] {
  const exempt = new Set([
    ...UNRENDERED_EXEMPTIONS.map((entry) => entry.file),
    ...LITERAL_EXEMPT_FILES,
  ]);
  return links
    .filter((link) => !exempt.has(link.file) && !routeExists(routes, link.href))
    .map((link) => ({
      file: link.file,
      line: link.line,
      detail: `${link.href.replaceAll(UNKNOWN, '${…}')} does not resolve to any route on disk`,
    }));
}

/**
 * Blanks out every comment, so a comment that EXPLAINS why a route is dead does not read as a
 * link to it. Line numbers are preserved (the newlines survive) so a violation still points at
 * the right line.
 */
export function stripComments(source: string): string {
  let out = '';
  let index = 0;
  let state: 'code' | 'line' | 'block' | 'single' | 'double' | 'template' = 'code';
  while (index < source.length) {
    const two = source.slice(index, index + 2);
    const char = source[index] ?? '';
    if (state === 'code') {
      if (two === '//') {
        state = 'line';
        index += 2;
        continue;
      }
      if (two === '/*') {
        state = 'block';
        index += 2;
        continue;
      }
      if (char === "'") state = 'single';
      else if (char === '"') state = 'double';
      else if (char === '`') state = 'template';
      out += char;
      index += 1;
      continue;
    }
    if (state === 'line') {
      if (char === '\n') state = 'code';
      out += char === '\n' ? '\n' : ' ';
      index += 1;
      continue;
    }
    if (state === 'block') {
      if (two === '*/') {
        state = 'code';
        out += '  ';
        index += 2;
        continue;
      }
      out += char === '\n' ? '\n' : ' ';
      index += 1;
      continue;
    }
    // Inside a string: copy verbatim; a backslash escapes the next character.
    if (char === '\\') {
      out += source.slice(index, index + 2);
      index += 2;
      continue;
    }
    if (
      (state === 'single' && char === "'") ||
      (state === 'double' && char === '"') ||
      (state === 'template' && char === '`')
    ) {
      state = 'code';
    }
    out += char;
    index += 1;
  }
  return out;
}

/** Part B — no known-dead M1 route appears as a string literal in the scanned sources. */
export function findDeadRouteLiterals(
  roots: readonly string[],
  repoRoot: string,
): readonly Violation[] {
  const exempt = new Set([
    ...UNRENDERED_EXEMPTIONS.map((entry) => entry.file),
    ...LITERAL_EXEMPT_FILES,
  ]);
  const violations: Violation[] = [];
  for (const root of roots) {
    if (!isDirectory(root)) continue;
    walk(root, (path) => {
      if (!SOURCE_EXTENSIONS.some((extension) => path.endsWith(extension))) return;
      const file = relative(repoRoot, path).split(sep).join('/');
      if (exempt.has(file)) return;
      stripComments(readFileSync(path, 'utf8'))
        .split('\n')
        .forEach((line, index) => {
          for (const route of KNOWN_DEAD_ROUTES) {
            const escaped = route.path.replaceAll('/', '\\/');
            // The dead path as a whole string literal, or — unless it is exact-only — as the
            // head of one (`/cart?ref=x`, `/commissions/request`).
            const tail = route.exactOnly === true ? `["'\`?]` : `["'\`?/]`;
            const pattern = new RegExp(`["'\`]${escaped}(?=${tail})`);
            if (pattern.test(line)) {
              violations.push({
                file,
                line: index + 1,
                detail: `${route.path} does not exist in M1 (${route.owner}) — nothing may link to it`,
              });
            }
          }
        });
    });
  }
  return violations;
}

/** The exemption's own proof: an unrendered component must actually be unrendered. */
export function assertExemptComponentsAreUnrendered(
  roots: readonly string[],
  repoRoot: string,
): readonly Violation[] {
  const violations: Violation[] = [];
  for (const root of roots) {
    if (!isDirectory(root)) continue;
    walk(root, (path) => {
      if (!SOURCE_EXTENSIONS.some((extension) => path.endsWith(extension))) return;
      const file = relative(repoRoot, path).split(sep).join('/');
      const content = readFileSync(path, 'utf8');
      for (const entry of UNRENDERED_EXEMPTIONS) {
        if (file === entry.file) continue;
        const index = content.indexOf(`<${entry.component}`);
        if (index >= 0) {
          violations.push({
            file,
            line: content.slice(0, index).split('\n').length,
            detail: `${entry.component} is exempt from the dead-link gate ONLY because nothing renders it in M1 — this file does`,
          });
        }
      }
    });
  }
  return violations;
}
