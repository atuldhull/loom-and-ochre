import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  assertExemptComponentsAreUnrendered,
  collectLinks,
  collectRoutes,
  findDeadRouteLiterals,
  findUnresolvableLinks,
  type Violation,
} from './dead-link-gate';

/**
 * The dead-link CI gate (phase 14g §3.2). Wired as `pnpm check:dead-links` and into `pnpm check`,
 * so a link to a route that does not exist cannot reach a visitor through a review that was
 * reading the diff and not the router.
 *
 * Scanned: the storefront's own sources, the design system, and the seeded page copy — the FAQ
 * and About bodies link out too, and those links 404 exactly as loudly as a header link does.
 */
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const appDir = join(repoRoot, 'apps', 'storefront', 'src', 'app');
const roots = [
  join(repoRoot, 'apps', 'storefront', 'src'),
  join(repoRoot, 'packages', 'ui', 'src'),
  join(repoRoot, 'sanity', 'seed'),
];

const routes = collectRoutes(appDir);
const links = collectLinks(roots, repoRoot);
const violations: Violation[] = [
  ...findUnresolvableLinks(links, routes),
  ...findDeadRouteLiterals(roots, repoRoot),
  ...assertExemptComponentsAreUnrendered(roots, repoRoot),
];

if (violations.length > 0) {
  console.error('Dead links found — M1 must never link to a route that does not exist (D1).');
  for (const violation of violations) {
    console.error(`  ✗ ${violation.file}:${String(violation.line)} — ${violation.detail}`);
  }
  console.error(`\n${String(violations.length)} dead link(s).`);
  process.exit(1);
}

console.log(
  `Dead-link gate holds: ${String(links.length)} internal links across ${String(roots.length)} trees, ` +
    `all resolving to ${String(routes.length)} routes on disk.`,
);
