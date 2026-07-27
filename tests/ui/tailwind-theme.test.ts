// @vitest-environment node
//
// Reads two stylesheets off disk. It renders nothing.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { breakpointTokens } from '@repo/ui';
import { describe, expect, it } from 'vitest';

/**
 * The Tailwind theme is derived, never authoritative (§13.14.2).
 *
 * `@theme inline` maps every token as a `var()` pointing at `tokens.css` — with exactly one
 * unavoidable exception. **A media query cannot read a custom property.** `@media (width >=
 * var(--bp-sm))` is invalid CSS, so Tailwind's five `--breakpoint-*` entries must carry literal
 * values, and a literal value written twice is a value that will drift.
 *
 * This spec is the only thing standing between us and that drift.
 */

const GLOBALS_CSS = fileURLToPath(
  new URL('../../apps/storefront/src/app/globals.css', import.meta.url),
);
const STYLES_CSS = fileURLToPath(new URL('../../packages/ui/src/styles.css', import.meta.url));

describe('the Tailwind theme is derived from the tokens', () => {
  const globals = readFileSync(GLOBALS_CSS, 'utf8');

  it('given @theme, when the breakpoints are read, then they equal canon §9.5 exactly', () => {
    for (const [name, value] of Object.entries(breakpointTokens)) {
      expect(globals).toContain(`--breakpoint-${name}: ${value};`);
    }
  });

  it('given @theme, when it is searched for a raw hex, then there is none', () => {
    const theme = globals.slice(globals.indexOf('@theme inline'), globals.indexOf('@layer base'));
    // Every colour, space, radius, shadow and easing entry is a var() into tokens.css. If a hex
    // ever appears here, someone has created a second source of truth for a colour.
    expect(theme).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it('given @theme, when a duration or ms literal is searched for, then there is none', () => {
    const theme = globals.slice(globals.indexOf('@theme inline'), globals.indexOf('@layer base'));
    expect(theme).not.toMatch(/\d+ms\b/);
  });

  it('given the design system, when it is searched, then there is no dark-mode block (FR-DS-009)', () => {
    const banned = 'prefers-color' + '-scheme';
    expect(globals).not.toContain(banned);
    expect(readFileSync(STYLES_CSS, 'utf8')).not.toContain(banned);
  });

  it('given styles.css, when its media queries are read, then they use the canon breakpoints', () => {
    // Same physical constraint as above: a media query cannot read a custom property, so the two
    // breakpoints the component layer actually switches on are written out. They must be canon's.
    const styles = readFileSync(STYLES_CSS, 'utf8');
    const used = [...styles.matchAll(/@media \(min-width: (\d+px)\)/g)].map((match) => match[1]);
    const allowed = new Set(Object.values(breakpointTokens));

    expect(used.length).toBeGreaterThan(0);
    for (const width of used) {
      expect(allowed.has(width as never)).toBe(true);
    }
  });
});
