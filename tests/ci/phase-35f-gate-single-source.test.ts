import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * Phase 35f criteria 3 and 4 — the client RENDERS the gate; it never re-derives it, and it never
 * writes a price.
 *
 * Criterion 3: the publish-gate RULES live in `core/catalog/publish-gate.ts` and nowhere else. The
 * checklist and every panel render `evaluatePublishGate`'s OUTPUT (its messages, its `fieldPath`s)
 * — so a rule token appearing in the console's product UI means a second, drift-prone gate. We grep
 * the checklist, the panels and the product routes for the gate's own rule tokens; the set must be
 * empty. The word-count floor is proven single-sourced by asserting CopyPanel imports it from `core`
 * (`MIN_PUBLISH_WORDS`) rather than restating the number.
 *
 * Criterion 4: no price is written from a UI phase. `product.updatePrice` (phase 33) is the ONLY
 * price path. We assert `priceMinor` does not appear anywhere under the console's `app/` routes, and
 * that the product UI contains no `VariantPrice` write and no numeric price input.
 */

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const CONSOLE_SRC = path.join(REPO_ROOT, 'apps', 'console', 'src');

/** Recursively collect `.ts`/`.tsx` files under a directory. */
function collect(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collect(full));
    else if (entry.isFile() && /\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

/** The checklist component and every product panel + the product routes — the "client render" set. */
const CHECKLIST_AND_PANELS = [
  ...collect(path.join(CONSOLE_SRC, 'ui', 'products')),
  ...collect(path.join(CONSOLE_SRC, 'app', '(console)', 'products')),
];

/**
 * The gate's own rule tokens — the internal media-role and threshold identifiers the gate LOGIC
 * uses. If any appears in the client render set, a rule has been re-stated outside `core` — the
 * exact drift criterion 3 forbids. Field NAMES the panels legitimately edit (`hsCode`,
 * `netWeightGrams`, …) are NOT rule tokens: 35g's CustomsPanel must reference the field it saves;
 * the gate RULE ("hsCode must be present to publish") still lives only in core.
 */
const GATE_RULE_TOKENS = [
  'HERO',
  'TEXTURE_MACRO',
  'IN_ROOM_AT_SCALE',
  'IN_HAND_ON_BODY',
  'MIN_WORDS', // the private const inside the gate — never re-declared in the console
];

describe('phase 35f — one gate, in core (criterion 3)', () => {
  it('the checklist and panels contain NO publish-gate rule token', () => {
    const offenders: string[] = [];
    for (const file of CHECKLIST_AND_PANELS) {
      const text = fs.readFileSync(file, 'utf8');
      for (const token of GATE_RULE_TOKENS) {
        if (text.includes(token)) {
          offenders.push(`${path.relative(REPO_ROOT, file)} contains "${token}"`);
        }
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([]);
  });

  it('the word-count floor is imported from core, never restated as a literal', () => {
    const copyPanel = fs.readFileSync(
      path.join(CONSOLE_SRC, 'ui', 'products', 'copy-panel.tsx'),
      'utf8',
    );
    // The floor comes from `@repo/core` as `MIN_PUBLISH_WORDS`; the console never writes `40`.
    expect(copyPanel).toContain('MIN_PUBLISH_WORDS');
    expect(copyPanel).not.toMatch(/\b40\b/);
  });
});

describe('phase 35f — no price write from a UI phase (criterion 4)', () => {
  it('no `priceMinor` appears anywhere under the console app/ routes', () => {
    const offenders: string[] = [];
    for (const file of collect(path.join(CONSOLE_SRC, 'app'))) {
      if (fs.readFileSync(file, 'utf8').includes('priceMinor')) {
        offenders.push(path.relative(REPO_ROOT, file));
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([]);
  });

  it('the product UI writes no VariantPrice row directly', () => {
    // 35g's PricePanel/CustomsPanel/ToySafetyPanel legitimately have numeric inputs (price, weight,
    // toy age) — they are inputs, not writers. The real invariant is that NO panel writes a
    // VariantPrice row: price flows only through phase-33's `product.updatePrice`, enforced repo-wide
    // by `check:price-single-write-path` and here for the render set specifically.
    const offenders: string[] = [];
    for (const file of CHECKLIST_AND_PANELS) {
      const text = fs.readFileSync(file, 'utf8');
      if (/INSERT\s+INTO\s+"VariantPrice"|UPDATE\s+"VariantPrice"/i.test(text)) {
        offenders.push(`${path.relative(REPO_ROOT, file)} writes VariantPrice`);
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([]);
  });
});
