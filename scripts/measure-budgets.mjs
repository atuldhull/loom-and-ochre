/**
 * The performance budgets, measured — not estimated, not asserted from memory.
 *
 * canon §5 / phase-02 AC 15:
 *   initial-route JS ≤ 170 KB compressed · CSS ≤ 60 KB · fonts ≤ 100 KB across ≤ 4 files.
 *
 * Why this file exists: phase 2 was reported green with a hand-counted "148.1 KB gzipped" that no
 * command reproduced — the sum had silently dropped one 39 KB initial chunk. A budget you cannot
 * re-run is a budget nobody is keeping. Run this and the number argues for itself.
 *
 *   pnpm build && pnpm budgets
 *
 * It reads the PRERENDERED HTML of `/` from `.next/server/app/index.html`, so it needs no running
 * server and gives the same answer on every machine. Every `<script src>` in that document is
 * fetched and executed on the initial load of the route — that is the definition of initial-route
 * JS, and that is what is summed here.
 *
 * Both codecs are reported deliberately. Vercel (the locked host, canon §3) negotiates brotli with
 * every modern browser, so brotli is the number a real visitor pays; gzip is the conservative floor
 * for any client or proxy that cannot take brotli. They currently straddle the JS budget, and
 * pretending otherwise by quoting only the flattering one is how a budget rots.
 *
 * This script REPORTS. It does not fail the build — the JS budget is currently breached on gzip and
 * held on brotli, and choosing which codec the 170 KB is denominated in is the owner's call, not a
 * script's. Wire it into CI as a gate once that call is made.
 */
import { readFileSync, statSync, readdirSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync, brotliCompressSync } from 'node:zlib';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const STOREFRONT = join(REPO_ROOT, 'apps', 'storefront');
const NEXT_DIR = join(STOREFRONT, '.next');
const PRERENDERED_HOME = join(NEXT_DIR, 'server', 'app', 'index.html');
const FONTS_DIR = join(STOREFRONT, 'public', 'fonts');

const KB = 1024;
const BUDGET = {
  js: 170 * KB,
  css: 60 * KB,
  fonts: 100 * KB,
  fontFiles: 4,
};

/** `/_next/static/chunks/abc.js` -> the file on disk. */
function assetPath(url) {
  return join(NEXT_DIR, url.replace(/^\/_next\//, ''));
}

function sizes(file) {
  const bytes = readFileSync(file);
  return {
    raw: bytes.length,
    gzip: gzipSync(bytes, { level: 9 }).length,
    brotli: brotliCompressSync(bytes).length,
  };
}

const kb = (n) => `${(n / KB).toFixed(1)} KB`;
const verdict = (actual, budget) => (actual <= budget ? 'PASS' : `FAIL (+${kb(actual - budget)})`);

let html;
try {
  html = readFileSync(PRERENDERED_HOME, 'utf8');
} catch {
  console.error(`No prerendered home page at ${PRERENDERED_HOME}.\nRun \`pnpm build\` first.`);
  process.exit(1);
}

// Every <script src> in the served document: fetched and executed on the initial load, by definition.
const scriptUrls = [
  ...new Set([...html.matchAll(/<script\s+src="(\/_next\/static\/[^"]+\.js)"/g)].map((m) => m[1])),
];
const cssUrls = [
  ...new Set(
    [...html.matchAll(/<link[^>]+href="(\/_next\/static\/[^"]+\.css)"/g)].map((m) => m[1]),
  ),
];

if (scriptUrls.length === 0) {
  console.error('Found no <script src> tags in the prerendered home page. Has the build changed?');
  process.exit(1);
}

console.log('\nInitial-route JS — every <script src> on `/`\n');
const js = { raw: 0, gzip: 0, brotli: 0 };
for (const url of scriptUrls.sort()) {
  const s = sizes(assetPath(url));
  js.raw += s.raw;
  js.gzip += s.gzip;
  js.brotli += s.brotli;
  console.log(
    `  ${basename(url).padEnd(30)} gzip ${kb(s.gzip).padStart(9)}   br ${kb(s.brotli).padStart(9)}`,
  );
}
console.log(`  ${''.padEnd(30, '-')}`);
console.log(
  `  ${`${scriptUrls.length} chunks`.padEnd(30)} gzip ${kb(js.gzip).padStart(9)}   br ${kb(js.brotli).padStart(9)}`,
);
console.log(
  `\n  budget ${kb(BUDGET.js)}   gzip: ${verdict(js.gzip, BUDGET.js)}   brotli: ${verdict(js.brotli, BUDGET.js)}`,
);

console.log('\nCSS\n');
const css = { raw: 0, gzip: 0, brotli: 0 };
for (const url of cssUrls.sort()) {
  const s = sizes(assetPath(url));
  css.raw += s.raw;
  css.gzip += s.gzip;
  css.brotli += s.brotli;
  console.log(
    `  ${basename(url).padEnd(30)} raw ${kb(s.raw).padStart(9)}   gzip ${kb(s.gzip).padStart(9)}`,
  );
}
console.log(
  `\n  budget ${kb(BUDGET.css)} raw   raw: ${verdict(css.raw, BUDGET.css)}   gzip: ${verdict(css.gzip, BUDGET.css)}`,
);

console.log('\nFonts (NFR-DS-002: ≤ 100 KB, ≤ 4 files)\n');
const fontFiles = readdirSync(FONTS_DIR);
let fontBytes = 0;
for (const file of fontFiles) {
  const bytes = statSync(join(FONTS_DIR, file)).size;
  fontBytes += bytes;
  console.log(`  ${file.padEnd(38)} ${String(bytes).padStart(7)} B`);
}
console.log(
  `\n  ${fontFiles.length} file(s), ${fontBytes} B   size: ${verdict(fontBytes, BUDGET.fonts)}   count: ${fontFiles.length <= BUDGET.fontFiles ? 'PASS' : 'FAIL'}\n`,
);
