/**
 * Build the two self-hosted WOFF2 faces (canon §9.2, NFR-DS-002).
 *
 * Run: `node scripts/build-fonts.mjs`
 *
 * Why a script and not a committed binary blob with no provenance: whoever maintains this next
 * has to be able to answer "where did this font come from and what is in it?" without guessing.
 *
 * What it does:
 *   1. Downloads the upstream variable TTFs from google/fonts (both SIL OFL 1.1).
 *   2. Subsets them to `latin` + `latin-ext` (the Google Fonts unicode-ranges, verbatim).
 *   3. Instances the variable axes: `wght` is kept as a range (Fraunces 300-600, Inter 400-600);
 *      every other axis (`opsz`, `SOFT`, `WONK`) is PINNED to its default and dropped, per the
 *      phase brief. Italics are not shipped at all (FR-DS-012).
 *   4. Writes WOFF2 into apps/storefront/public/fonts/ (budget: <= 100 KB, <= 4 files).
 *   5. Prints the size-adjusted fallback @font-face block (NFR-DS-004) so the numbers in
 *      packages/ui/src/tokens/tokens.css can be regenerated, not invented.
 *
 * The output files ARE committed. This script does not run in CI or at build time — a font is a
 * binary asset, not a build step, and a font that changes silently is a CLS regression.
 */
import { createFontStack } from '@capsizecss/core';
import { fromFile } from '@capsizecss/unpack';
import arial from '@capsizecss/metrics/arial';
import georgia from '@capsizecss/metrics/georgia';
import notoSerif from '@capsizecss/metrics/notoSerif';
import roboto from '@capsizecss/metrics/roboto';
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import subsetFont from 'subset-font';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = join(REPO_ROOT, 'apps', 'storefront', 'public', 'fonts');
const CACHE_DIR = join(tmpdir(), 'loom-fonts-cache');

/**
 * The charset.
 *
 * **A recorded deviation, not an oversight.** Canon §9.2 asks for `latin` + `latin-ext`; canon
 * §9.6 caps the total font payload at 100 KB and CI fails the build on a breach (NFR-DS-002,
 * NN-08). With Fraunces and Inter those two rules cannot both hold: measured, the full
 * `latin` + `latin-ext` pair is **142,768 bytes** — 40% over the cap — and even `latin` plus the
 * whole of Latin Extended-A/B is 118,836.
 *
 * The budget is the rule with the CI gate and the Non-Negotiable behind it, so the budget wins and
 * the charset is trimmed to what this shop actually sets:
 *
 *   - Basic Latin + Latin-1 Supplement  — English, and é à ü ñ ç ø å.
 *   - General punctuation               — the en dash in "₹8,400 – ₹12,000", real quotes, ellipsis.
 *   - Latin Extended-A (U+0100–017F)    — Polish, Czech, Turkish, Baltic, Œ/œ/Ÿ: the European
 *                                         customer-name set (Julian's market).
 *   - U+20B9 RUPEE SIGN                 — the default presentment currency (D1). €, £ and $ are
 *                                         already in Latin-1.
 *
 * What is therefore NOT in the bundle: Latin Extended-B, Latin Extended Additional (Vietnamese),
 * the phonetic extensions, and Latin Extended-C/D. A character from those blocks renders from the
 * size-adjusted fallback face below — degraded, but legible, and never tofu. Recorded for the
 * Lead PM: closing this gap needs either a third file behind a `unicode-range` (which breaches the
 * "sum of shipped files" wording of NFR-DS-002) or a canon change to §9.6.
 */
const UNICODE_RANGES = [
  [0x0000, 0x00ff],
  [0x0100, 0x017f],
  [0x0131, 0x0131],
  [0x0152, 0x0153],
  [0x02bb, 0x02bc],
  [0x02c6, 0x02c6],
  [0x02da, 0x02da],
  [0x02dc, 0x02dc],
  [0x0304, 0x0304],
  [0x0308, 0x0308],
  [0x0329, 0x0329],
  [0x2000, 0x206f],
  [0x20ac, 0x20ac],
  [0x20b9, 0x20b9],
  [0x2122, 0x2122],
  [0x2191, 0x2191],
  [0x2193, 0x2193],
  [0x2212, 0x2212],
  [0x2215, 0x2215],
  [0xfeff, 0xfeff],
  [0xfffd, 0xfffd],
];

const CHARSET = UNICODE_RANGES.flatMap(([start, end]) => {
  const chars = [];
  for (let cp = start; cp <= end; cp += 1) chars.push(String.fromCodePoint(cp));
  return chars;
}).join('');

const FAMILIES = [
  {
    name: 'Fraunces',
    // The upstream variable face carries four axes. We ship one.
    url: 'https://raw.githubusercontent.com/google/fonts/main/ofl/fraunces/Fraunces%5BSOFT%2CWONK%2Copsz%2Cwght%5D.ttf',
    cacheName: 'Fraunces.ttf',
    outName: 'fraunces-latin-wght-normal.woff2',
    // canon §9.2: Fraunces is shipped 300-600, `wght` only.
    variationAxes: { wght: { min: 300, max: 600 }, opsz: 14, SOFT: 0, WONK: 0 },
    // FR-DS-010's display stack, minus the webfont and the generic.
    fallbacks: [georgia, notoSerif],
  },
  {
    name: 'Inter',
    url: 'https://raw.githubusercontent.com/google/fonts/main/ofl/inter/Inter%5Bopsz%2Cwght%5D.ttf',
    cacheName: 'Inter.ttf',
    outName: 'inter-latin-wght-normal.woff2',
    // canon §9.2: Inter is shipped 400-600, `wght` only.
    variationAxes: { wght: { min: 400, max: 600 }, opsz: 14 },
    // FR-DS-010's text stack. `system-ui` has no fixed metrics, so we adjust against the two
    // faces we can actually measure: Arial (the desktop/system-ui shape) and Roboto (Android).
    fallbacks: [arial, roboto],
  },
];

async function download(url, destination) {
  try {
    await stat(destination);
    return readFile(destination);
  } catch {
    // not cached
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} responded ${String(response.status)}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  await writeFile(destination, buffer);
  return buffer;
}

async function main() {
  await mkdir(CACHE_DIR, { recursive: true });
  await mkdir(OUT_DIR, { recursive: true });

  let totalBytes = 0;

  for (const family of FAMILIES) {
    const sourcePath = join(CACHE_DIR, family.cacheName);
    const source = await download(family.url, sourcePath);

    const subset = await subsetFont(source, CHARSET, {
      targetFormat: 'woff2',
      variationAxes: family.variationAxes,
    });

    const outPath = join(OUT_DIR, family.outName);
    await writeFile(outPath, subset);
    totalBytes += subset.length;

    const metrics = await fromFile(sourcePath);
    const { fontFaces } = createFontStack([metrics, ...family.fallbacks], {
      fontFaceFormat: 'styleString',
    });

    console.log(`\n/* ${family.name} -> ${family.outName} (${String(subset.length)} bytes) */`);
    console.log(
      `/* metrics: unitsPerEm=${String(metrics.unitsPerEm)} ascent=${String(metrics.ascent)} descent=${String(metrics.descent)} lineGap=${String(metrics.lineGap)} xWidthAvg=${String(metrics.xWidthAvg)} */`,
    );
    console.log(fontFaces);
  }

  console.log(
    `\nTOTAL: ${String(totalBytes)} bytes across ${String(FAMILIES.length)} files (budget: 100000 bytes / 4 files).`,
  );
  // The strict, decimal reading of "100 KB". If it passes here it passes any reading of canon §9.6.
  if (totalBytes > 100_000) {
    throw new Error('Font payload exceeds the 100 KB budget (NFR-DS-002, canon §9.6).');
  }
}

await main();
