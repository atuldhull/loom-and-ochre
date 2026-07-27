/**
 * check:brand-name-setting — phase 34g / NN-07's anti-regression gate, as a CI grep.
 *
 * The shop name is an owner-editable `Setting` row (`Setting.brandName`, read through
 * `db/repositories/settings`), NEVER a build-time env var. Until 34g it was `NEXT_PUBLIC_BRAND_NAME`
 * — a `NEXT_PUBLIC_*` value baked into the client bundle at build time, which is exactly the
 * property that made the shop name un-editable without a deploy. 34g deleted it everywhere.
 *
 * This script fails the build if ANY source file (or `.env.example`) names that variable again. A
 * future edit that "just adds it back" reintroduces the deploy-time coupling this phase removed, so
 * the coupling is now guarded, not merely absent (mirrors `check:price-single-write-path`).
 *
 * It scans the real source roots — the app `src` trees, every package `src` tree, and `db/` —
 * plus `.env.example`. It deliberately does NOT scan `scripts/` (this file must contain the token to
 * search for it), `docs/` (the phase prompts that predate the deletion legitimately reference the
 * old name and are not edited), `tests/` (a spec comment is not the coupling), or build output.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(import.meta.dirname, '..');

// The banned token, assembled from parts so THIS file's own source never trips a broader scan.
const BANNED = ['NEXT', 'PUBLIC', 'BRAND', 'NAME'].join('_');

/** The source roots the coupling could live in. Forward slashes; resolved against the repo root. */
const SCAN_ROOTS: readonly string[] = [
  'apps/storefront/src',
  'apps/console/src',
  'packages/core/src',
  'packages/env/src',
  'packages/db/src',
  'packages/ui/src',
  'db',
];

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.next' || entry === 'dist') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...walk(full));
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry) && !/\.test\.(ts|tsx)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

const offenders: string[] = [];

for (const root of SCAN_ROOTS) {
  const abs = join(ROOT, root);
  if (!existsSync(abs)) continue;
  for (const file of walk(abs)) {
    if (readFileSync(file, 'utf8').includes(BANNED)) {
      offenders.push(relative(ROOT, file).split('\\').join('/'));
    }
  }
}

// `.env.example` documents the env contract; the brand name must not reappear there either.
const envExample = join(ROOT, '.env.example');
if (existsSync(envExample) && readFileSync(envExample, 'utf8').includes(`${BANNED}=`)) {
  offenders.push('.env.example');
}

if (offenders.length > 0) {
  console.error(`A source reference to ${BANNED} exists — the shop name is a Setting, not an env var (34g/NN-07):`);
  for (const line of offenders) console.error(`  - ${line}`);
  process.exit(1);
}

console.log(`Brand-name-is-a-Setting holds: no source names ${BANNED} (it is Setting.brandName).`);
