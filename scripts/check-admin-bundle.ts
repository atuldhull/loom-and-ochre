import fs from 'node:fs';
import path from 'node:path';

import {
  buildModuleGraph,
  collectRouteEntries,
  importChain,
  manifestEntriesMissingFromWalk,
  readRouteManifest,
  toRelative,
} from './lib/module-graph';

/**
 * CI ASSERTION 3 of 3 — the converse (`SEC-207`): the ADMIN origin carries no payment-gateway
 * SDK, no Cloudinary browser SDK/widget, and no shop checkout.
 *
 * Three claims:
 *   1. No module reachable from a console route imports `razorpay`, `stripe` or `@stripe/*`.
 *      Under AMENDMENT-01 no PSP script, domain or SDK loads on OUR origin at all
 *      (`NFR-SEC-270`) — least of all the one origin that can change a price.
 *   1b. No module reachable from a console route imports the Cloudinary BROWSER SDK / upload
 *      widget / JS SDK (`cloudinary`, `cloudinary-core`, `@cloudinary/*`, `cloudinary-video-player`)
 *      — phase 35h §3, `_context.md` §6.7: the resumable upload queue hand-rolls its own
 *      `XMLHttpRequest`; no third-party script loads on the admin origin. Our OWN server-side
 *      signing adapter (`@repo/adapter-cloudinary`) is not a browser SDK and is allowed.
 *   2. The console's ROUTE MANIFEST contains no `/checkout` and no `/cart` route. The console
 *      *serves* `/checkout` — as the frozen generic 404, from the catch-all — and that is
 *      correct. A catch-all match is not a route, so this asserts on the manifest, never on
 *      the HTTP response.
 *
 * Usage: `tsx scripts/check-admin-bundle.ts [repoRoot]`. Exit 1 naming the file and the
 * import; exit 0 silent when clean.
 */

const root = path.resolve(process.argv[2] ?? '.');
const consoleApp = path.join(root, 'apps', 'console');

/** The payment SDKs. `stripe` matches the package, never a word inside a longer specifier. */
const PAYMENT_SDK_SPECIFIERS = [
  /^razorpay(\/|$)/,
  /^stripe(\/|$)/,
  /^@stripe\//,
  /^@razorpay\//,
] as const;

/**
 * The Cloudinary BROWSER packages (phase 35h §3). The vendor's own upload widget / JS SDK / React
 * bindings must never reach the admin origin — the queue uploads with its own `XMLHttpRequest`. Our
 * server-only signing adapter is `@repo/adapter-cloudinary`, which these patterns deliberately do
 * NOT match (it is not a browser SDK, and it names the vendor only under `adapters/`).
 */
const CLOUDINARY_BROWSER_SDK_SPECIFIERS = [
  /^cloudinary(\/|$)/,
  /^cloudinary-core(\/|$)/,
  /^cloudinary-video-player(\/|$)/,
  /^@cloudinary\//,
] as const;

/** A route path that starts with either of these is a shop checkout surface. */
const FORBIDDEN_ROUTE_PREFIXES = ['/checkout', '/cart'];

const failures: string[] = [];

const entries = collectRouteEntries(consoleApp);
if (entries.length === 0) {
  failures.push(
    `No route entries found under ${toRelative(root, consoleApp)}/src/app — refusing to pass a scan that scanned nothing.`,
  );
}

const graph = buildModuleGraph(root, entries, new Map([['@/', path.join(consoleApp, 'src')]]));

for (const [file, specifiers] of graph.specifiers) {
  for (const specifier of specifiers) {
    if (PAYMENT_SDK_SPECIFIERS.some((pattern) => pattern.test(specifier))) {
      const chain = importChain(graph, root, file);
      failures.push(
        `${toRelative(root, file)} imports the payment SDK "${specifier}" — no gateway SDK may reach the admin origin (SEC-207, NFR-SEC-270).\n    ${chain.join('\n      → ')}`,
      );
    }
    if (CLOUDINARY_BROWSER_SDK_SPECIFIERS.some((pattern) => pattern.test(specifier))) {
      const chain = importChain(graph, root, file);
      failures.push(
        `${toRelative(root, file)} imports the Cloudinary browser SDK/widget "${specifier}" — the admin origin loads no third-party script; the upload queue hand-rolls XMLHttpRequest (phase 35h §3, _context.md §6.7).\n    ${chain.join('\n      → ')}`,
      );
    }
  }
}

// --- The route manifest ----------------------------------------------------------------------
/**
 * The built manifest is the authority when a build is present; without one, the app directory
 * is walked instead, so the gate still has teeth on a fresh clone (`pnpm check` does not build).
 */
function routePathsFromDisk(): string[] {
  const appDir = path.join(consoleApp, 'src', 'app');
  return collectRouteEntries(consoleApp)
    .filter((file) => file.startsWith(appDir))
    .map((file) => {
      const segments = path
        .dirname(path.relative(appDir, file))
        .replaceAll('\\', '/')
        .split('/')
        .filter((segment) => segment !== '.' && !/^\(.*\)$/.test(segment));
      return `/${segments.join('/')}`.replace(/\/$/, '') || '/';
    });
}

const manifest = readRouteManifest(consoleApp);
const routePaths = manifest === null ? routePathsFromDisk() : Object.values(manifest);
const manifestSource =
  manifest === null
    ? 'apps/console/src/app (no build present)'
    : 'apps/console/.next/app-path-routes-manifest.json';

if (manifest !== null) {
  for (const key of manifestEntriesMissingFromWalk(consoleApp, manifest, entries)) {
    failures.push(
      `Route manifest entry "${key}" has no source file in the walked entry set — the scan would miss it (${manifestSource}).`,
    );
  }
}

for (const routePath of routePaths) {
  for (const prefix of FORBIDDEN_ROUTE_PREFIXES) {
    if (routePath === prefix || routePath.startsWith(`${prefix}/`)) {
      failures.push(
        `${manifestSource} declares the route "${routePath}" — the admin origin has no checkout and no cart (SEC-207).`,
      );
    }
  }
}

// A console build that never happened cannot be asserted on; say so rather than pass silently
// on an empty directory.
if (manifest === null && !fs.existsSync(path.join(consoleApp, 'src', 'app'))) {
  failures.push('apps/console/src/app does not exist — there is nothing to assert.');
}

if (failures.length > 0) {
  console.error('Admin bundle assertions failed:');
  for (const failure of failures) console.error(`  ${failure}`);
  process.exit(1);
}
