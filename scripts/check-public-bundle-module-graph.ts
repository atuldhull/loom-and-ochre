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
 * CI ASSERTION 1 of 3 (`SEC-201` part 1; canon §6 rule 7 — *the public bundle contains zero
 * admin code, and CI asserts it*).
 *
 * Walk the storefront's import graph from every route entry and fail on any edge that reaches
 * the admin boundary:
 *
 *   • `apps/console/**`                  — the admin origin's own code
 *   • `packages/core/src/admin-auth/**`  — the allowlist and the two-gate check
 *
 * The offending IMPORT CHAIN is printed file by file, from the route entry down to the
 * boundary, because "something imports admin code" is not actionable and "this page → this
 * helper → this module" is.
 *
 * THIS IS THE ASSERTION THE CORE BARREL BREAKS. `packages/core/src/index.ts` deliberately does
 * not re-export `admin-auth` (phase 30b §1.1 F); the moment it does, every storefront
 * `@repo/core` import reaches the boundary and this script goes red. That is the point of it.
 *
 * Usage: `tsx scripts/check-public-bundle-module-graph.ts [repoRoot]`. Exits 1 with the chain
 * printed; exits 0 silent when clean.
 */

const root = path.resolve(process.argv[2] ?? '.');
const storefront = path.join(root, 'apps', 'storefront');

/** A reachable file under one of these is the violation. Repo-relative, forward slashes. */
const ADMIN_BOUNDARIES = [
  'apps/console/',
  'packages/core/src/admin-auth/',
  // Phase 31a: `core/authz` is the admin authorisation kernel and carries admin ACTION NAMES
  // (`admin.registerPasskey`, `admin.redeemRecoveryCode`, …). `SEC-201` puts those out of the
  // public bundle just as firmly as the allowlist, so it joins the boundary the day it exists —
  // and, like `admin-auth`, it is absent from the `@repo/core` barrel for the same reason.
  'packages/core/src/authz/',
];

/**
 * The same boundary expressed as specifier text. Belt and braces: a specifier we failed to
 * resolve to a file (a typo, a missing export map entry) must still be caught, because an
 * unresolvable admin import is exactly as forbidden as a resolvable one.
 */
const ADMIN_SPECIFIERS = [
  /^@repo\/core\/admin-auth(\/|$)/,
  /^@repo\/core\/authz(\/|$)/,
  /^@repo\/console(\/|$)/,
  /apps\/console\//,
];

const entries = collectRouteEntries(storefront);
const failures: string[] = [];

if (entries.length === 0) {
  failures.push(
    `No route entries found under ${toRelative(root, storefront)}/src/app — refusing to pass a walk that walked nothing.`,
  );
}

// The filesystem walk must cover everything the last build shipped. A route in the manifest
// that the walk missed would be an unscanned entry, i.e. a hole in the gate.
const manifest = readRouteManifest(storefront);
if (manifest !== null) {
  for (const key of manifestEntriesMissingFromWalk(storefront, manifest, entries)) {
    failures.push(
      `Route manifest entry "${key}" has no source file in the walked entry set — the scan would miss it (apps/storefront/.next/app-path-routes-manifest.json).`,
    );
  }
}

const graph = buildModuleGraph(root, entries, new Map([['@/', path.join(storefront, 'src')]]));

for (const file of graph.files) {
  const relative = toRelative(root, file);
  if (!ADMIN_BOUNDARIES.some((boundary) => relative.startsWith(boundary))) continue;
  const chain = importChain(graph, root, file);
  failures.push(
    `${chain[0] ?? relative} reaches the admin boundary ${relative} (SEC-201, canon §6 rule 7).\n    ${chain.join('\n      → ')}`,
  );
}

for (const { file, specifier } of graph.unresolved) {
  if (!ADMIN_SPECIFIERS.some((pattern) => pattern.test(specifier))) continue;
  failures.push(
    `${toRelative(root, file)} imports "${specifier}" — an admin-boundary specifier reachable from a public route (SEC-201).`,
  );
}

if (failures.length > 0) {
  console.error('Public bundle module graph reaches the admin boundary:');
  for (const failure of failures) console.error(`  ${failure}`);
  process.exit(1);
}
