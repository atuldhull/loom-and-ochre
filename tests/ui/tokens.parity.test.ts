// @vitest-environment node
//
// This spec reads a stylesheet off disk; it renders nothing. jsdom's `import.meta.url` is not a
// file URL, so the whole file runs in node instead.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { tokenCssVariables } from '@repo/ui';
import { describe, expect, it } from 'vitest';

/**
 * `tokens.ts` and `tokens.css` are twins, and this is the test that makes that true rather than
 * hopeful. It compares them **in both directions**: a property in the CSS that is missing from the
 * TS fails, and a key in the TS that is missing from the CSS fails.
 *
 * A token that canon §9 does not define fails this test exactly as hard as a token that is missing,
 * which is the point — adding one is a canon change, not an author's decision (§13.14.1).
 */

const TOKENS_CSS = fileURLToPath(
  new URL('../../packages/ui/src/tokens/tokens.css', import.meta.url),
);

/**
 * The custom properties declared on the BASE `:root` block. The two `@media` blocks that redefine
 * `--gutter` and `--page-padding` are deliberately not read: those are the same two tokens at a
 * different breakpoint, not two more tokens.
 */
function baseRootProperties(): Record<string, string> {
  const source = readFileSync(TOKENS_CSS, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

  const start = source.indexOf(':root {');
  if (start === -1) throw new Error('tokens.css has no :root block.');

  const open = source.indexOf('{', start);
  const close = source.indexOf('}', open);
  const block = source.slice(open + 1, close);

  const properties: Record<string, string> = {};
  for (const declaration of block.split(';')) {
    const [rawName, ...rawValue] = declaration.split(':');
    const name = rawName?.trim() ?? '';
    if (!name.startsWith('--')) continue;
    properties[name] = rawValue.join(':').trim();
  }

  return properties;
}

describe('tokens.ts <-> tokens.css parity', () => {
  const css = baseRootProperties();
  const ts = tokenCssVariables();

  it('given tokens.ts, when every key is looked up in tokens.css, then none is missing', () => {
    const missing = Object.keys(ts).filter((name) => !(name in css));
    expect(missing).toEqual([]);
  });

  it('given tokens.css, when every custom property is looked up in tokens.ts, then none is extra', () => {
    const extra = Object.keys(css).filter((name) => !(name in ts));
    expect(extra).toEqual([]);
  });

  it('given a token in both, when the values are compared, then they are identical', () => {
    const drifted = Object.entries(ts)
      .filter(([name, value]) => name in css && css[name] !== value)
      .map(([name, value]) => `${name}: ts=${value} css=${String(css[name])}`);

    expect(drifted).toEqual([]);
  });

  it('given canon §9, when the tokens are counted, then the counts are exactly what canon defines', () => {
    const count = (prefix: string) =>
      Object.keys(ts).filter((name) => name.startsWith(prefix)).length;

    expect(count('--color-')).toBe(18);
    // 11 type steps x 5 properties. The two family tokens are counted separately below.
    expect(count('--type-')).toBe(55);
    expect(count('--font-')).toBe(2);
    expect(count('--space-')).toBe(15); // Not 16. There is no space.7 and no space.9.
    expect(count('--radius-')).toBe(5);
    expect(count('--elevation-')).toBe(4);
    expect(count('--motion-')).toBe(4);
    expect(count('--ease-')).toBe(3);
    expect(count('--bp-')).toBe(5);
    expect(count('--container-')).toBe(4);
    expect(ts['--gutter']).toBeDefined();
    expect(ts['--page-padding']).toBeDefined();
  });

  it('given the responsive scalars, when tokens.css is read, then each is redefined at md and lg', () => {
    const source = readFileSync(TOKENS_CSS, 'utf8');

    expect(source).toContain('@media (min-width: 768px)');
    expect(source).toContain('@media (min-width: 1024px)');
    // canon §9.5: 16/20/24 and 20/32/48. Three values each, not one.
    expect(source).toMatch(/--gutter:\s*20px/);
    expect(source).toMatch(/--gutter:\s*24px/);
    expect(source).toMatch(/--page-padding:\s*32px/);
    expect(source).toMatch(/--page-padding:\s*48px/);
  });

  it('given FR-DS-009, when tokens.css is searched, then there is no dark-mode block', () => {
    expect(readFileSync(TOKENS_CSS, 'utf8')).not.toContain('prefers-color-scheme');
  });
});
