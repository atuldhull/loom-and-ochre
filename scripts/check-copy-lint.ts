import fs from 'node:fs';
import path from 'node:path';

/**
 * The phase-9b CI copy-lint (PRD §7.33 AC-PDP-09, §7.4.2 FR-PDP-005; NN-01/NN-02).
 *
 * Two closed rules, enforced over the storefront's rendering surfaces — `packages/ui/src`
 * and `apps/storefront/src` (the phase file's "ui/ or app/"):
 *
 *  1. The banned-phrase list (FR-PDP-005, verbatim): `SAVE`, `% OFF`, `WAS`, `HURRY`,
 *     `ENDS IN`, `LIMITED TIME`, `ONLY X LEFT`, `SELLING FAST` — plus "X people viewing"
 *     (AC-PDP-09's fake-social-proof line). Urgency theatre fails the build by name.
 *  2. Availability badge copy lives in `core/catalog/badge.ts` and NOWHERE else
 *     (AC-PLP-05 / phase 9b criterion 2): a literal `Small batch`, `One of one`,
 *     `Last one`, `Made to order` or `Pre-order ·` in ui/ or app/ means a component is
 *     composing a badge string a data change can silently contradict.
 *
 * The FR-PDP-005 tokens are matched CASE-SENSITIVELY on word boundaries — they are the
 * PRD's literal display strings, and prose like "this was photographed" or a comment saying
 * "we do not bribe with 10% off" must not trip them. The fake-social-proof line is matched
 * case-insensitively (its dark pattern survives a case change).
 *
 * The root defaults to the repo root; the tests point it at tests/fixtures/copy-lint/* to
 * prove the teeth (the money-checks pattern). Exit 1 with `file:line — <rule>` per
 * violation; exit 0 silent when clean.
 */

const root = path.resolve(process.argv[2] ?? '.');
const violations: string[] = [];

/** The FR-PDP-005 list. `·` is the badge's literal middle dot (repo trap #5). */
const BANNED_PHRASES: readonly { pattern: RegExp; label: string }[] = [
  { pattern: /\bSAVE\b/, label: 'banned phrase "SAVE" (FR-PDP-005)' },
  { pattern: /% ?OFF\b/, label: 'banned phrase "% OFF" (FR-PDP-005)' },
  { pattern: /\bWAS\b/, label: 'banned phrase "WAS" (FR-PDP-005)' },
  { pattern: /\bHURRY\b/, label: 'banned phrase "HURRY" (FR-PDP-005)' },
  { pattern: /\bENDS IN\b/, label: 'banned phrase "ENDS IN" (FR-PDP-005)' },
  { pattern: /\bLIMITED TIME\b/, label: 'banned phrase "LIMITED TIME" (FR-PDP-005)' },
  { pattern: /\bONLY \d+ LEFT\b/, label: 'banned phrase "ONLY X LEFT" (FR-PDP-005)' },
  { pattern: /\bSELLING FAST\b/, label: 'banned phrase "SELLING FAST" (FR-PDP-005)' },
  {
    pattern: /\bpeople (?:are )?viewing\b/i,
    label: 'fake social proof "X people viewing" (AC-PDP-09)',
  },
];

/** Badge copy outside core/catalog/badge.ts (phase 9b §2.3 — the exact five markers). */
const BADGE_COPY_MARKERS: readonly { pattern: RegExp; label: string }[] = [
  'Small batch',
  'One of one',
  'Last one',
  'Made to order',
  'Pre-order ·',
].map((marker) => ({
  pattern: new RegExp(marker.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)),
  label: `literal badge copy "${marker}" outside core/catalog/badge.ts (criterion 2)`,
}));

const SCAN_ROOTS = [path.join('packages', 'ui', 'src'), path.join('apps', 'storefront', 'src')];
const EXTENSIONS = ['.ts', '.tsx', '.css'];

function walk(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (EXTENSIONS.some((extension) => entry.name.endsWith(extension))) out.push(full);
  }
  return out;
}

const relative = (file: string) => path.relative(root, file).replaceAll('\\', '/');

for (const scanRoot of SCAN_ROOTS) {
  for (const file of walk(path.join(root, scanRoot))) {
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      for (const rule of [...BANNED_PHRASES, ...BADGE_COPY_MARKERS]) {
        if (rule.pattern.test(line)) {
          violations.push(`${relative(file)}:${i + 1} — ${rule.label}`);
        }
      }
    });
  }
}

if (violations.length > 0) {
  console.error('copy-lint: honest-copy violations found (phase 9b §2.3):');
  for (const violation of violations) console.error(`  ${violation}`);
  process.exit(1);
}
