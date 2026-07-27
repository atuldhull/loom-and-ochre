/**
 * check:price-single-write-path — phase 35g acceptance criterion 1 (the money path), as a CI grep.
 *
 * The ONLY thing that may INSERT/UPDATE/`.set(` a `VariantPrice` row is phase 33's
 * `actions/price.ts` (`product.updatePrice` + its undo). This script fails the build if any OTHER
 * file under the console app writes one — a second price path is a price change with no swing guard,
 * no typed re-entry, no step-up and no owner alert (canon §6 rule 11, §24.4.4).
 *
 * It scans `apps/console/src/**` (the whole admin app, incl. `actions/product.ts` and every 35g
 * panel/route) and looks for a `VariantPrice` write. `actions/price.ts` is the sanctioned home and
 * is exempt; everything else must only READ.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const SCAN_DIR = join(ROOT, 'apps', 'console', 'src');

// The one sanctioned price-writer (phase 33c). Relative to the repo root, forward slashes.
const EXEMPT = new Set(['apps/console/src/actions/price.ts']);

/** A write to VariantPrice: a SQL INSERT/UPDATE naming the table, or a Drizzle `.insert/.update`. */
const WRITE_PATTERNS: readonly RegExp[] = [
  /INSERT\s+INTO\s+"?VariantPrice"?/i,
  /UPDATE\s+"?VariantPrice"?\s+SET/i,
  /\.insert\(\s*variantPrice\s*\)/,
  /\.update\(\s*variantPrice\s*\)/,
];

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...walk(full));
    } else if (/\.(ts|tsx)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

const offenders: string[] = [];
for (const file of walk(SCAN_DIR)) {
  const rel = relative(ROOT, file).split('\\').join('/');
  if (EXEMPT.has(rel)) continue;
  const source = readFileSync(file, 'utf8');
  for (const pattern of WRITE_PATTERNS) {
    if (pattern.test(source)) {
      offenders.push(`${rel} — matched ${pattern.source}`);
      break;
    }
  }
}

if (offenders.length > 0) {
  console.error('A VariantPrice write exists outside phase 33 product.updatePrice:');
  for (const line of offenders) console.error(`  - ${line}`);
  process.exit(1);
}

console.log('Price single-write-path holds: only actions/price.ts writes a VariantPrice row.');
