import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { isUnder3Safe } from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 7A AC 8 — TSG-03 (canon §4.5): the under-3 safety predicate is DERIVED from
 * `ageSuitabilityMonths < 36 OR hasLoosePartsDeclaration = true` and never reads a Tag of any kind.
 * Dormant at launch (no `toys` leaves under AMENDMENT-02); built and tested anyway.
 * This one can hurt a person — the null case is the whole point.
 */

describe('isUnder3Safe — TSG-03, never a tag', () => {
  it('given hasLoosePartsDeclaration = true with NO care tag anywhere in the model, when checked, then it is excluded', () => {
    expect(isUnder3Safe({ ageSuitabilityMonths: 48, hasLoosePartsDeclaration: true })).toBe(false);
  });

  it('given ageSuitabilityMonths = 18, when checked, then it is excluded', () => {
    expect(isUnder3Safe({ ageSuitabilityMonths: 18, hasLoosePartsDeclaration: false })).toBe(false);
  });

  it('given ageSuitabilityMonths = null, when checked, then it NEVER passes — unrecorded is not safe', () => {
    expect(isUnder3Safe({ ageSuitabilityMonths: null, hasLoosePartsDeclaration: false })).toBe(
      false,
    );
  });

  it('given ageSuitabilityMonths = 36 with no small parts, when checked, then it passes', () => {
    expect(isUnder3Safe({ ageSuitabilityMonths: 36, hasLoosePartsDeclaration: false })).toBe(true);
  });

  it('given the 35-month boundary, when checked, then 35 is excluded and 36 is the floor', () => {
    expect(isUnder3Safe({ ageSuitabilityMonths: 35, hasLoosePartsDeclaration: false })).toBe(false);
  });

  it('given both hazards at once, when checked, then it is excluded', () => {
    expect(isUnder3Safe({ ageSuitabilityMonths: 12, hasLoosePartsDeclaration: true })).toBe(false);
  });
});

describe('the under-3 care tag slug lives in EXACTLY ONE place in core/ (kept honest in CI)', () => {
  const CORE_SRC = fileURLToPath(new URL('../../../packages/core/src', import.meta.url));

  function walk(dir: string): string[] {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walk(full));
      else if (entry.name.endsWith('.ts')) out.push(full);
    }
    return out;
  }

  it('given every file under core/, when searched, then the slug appears ONLY in catalog/toy-safety.ts', () => {
    // Phase 35b makes the `care:not-suitable-under-3` Tag a FAIL-SAFE input to the single under-3
    // derivation (it can only ADD a warning). It therefore appears — deliberately — in exactly one
    // core module. Anywhere else is a second derivation trying to read a Tag; that is the failure.
    // Assembled so THIS file never plants the string it hunts.
    const slug = ['not', 'suitable', 'under', '3'].join('-');
    const found: string[] = [];
    for (const file of walk(CORE_SRC)) {
      if (fs.readFileSync(file, 'utf8').includes(slug)) {
        found.push(path.relative(CORE_SRC, file).split(path.sep).join('/'));
      }
    }
    expect(found).toEqual(['catalog/toy-safety.ts']);
  });
});
