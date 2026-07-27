import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * THE ONE-COMPONENT GATE (phase 15e §3, AC 6).
 *
 * Phase 15e exists because image degradation had drifted: every surface hand-rolled its own
 * `<img>` and its own failure state, so some rendered the designed placeholder, some rendered a
 * broken-image icon with alt text spilling across the layout, and one collapsed its own box and
 * left a ~700 px hole mid-PDP. Fixing the surfaces one by one fixes them until the next surface is
 * written — the same way it drifted the first time.
 *
 * So this is the structural guard, in the spirit of 14g's dead-link gate: **exactly one file in
 * the storefront and the design system may emit an `<img>` element.** A new surface that hand-rolls
 * one fails the suite the moment it is written, with this message telling the author what to use.
 *
 * The same rule covers `<picture>` and `<source>`: negotiation belongs inside ImageFrame too, or a
 * surface can smuggle a dead `srcset` past the placeholder.
 */

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** The ONE sanctioned image component. */
const IMAGE_COMPONENT = 'packages/ui/src/media/image-frame.tsx';

/**
 * Trees that render the storefront. `apps/storefront/e2e` is excluded: those specs ASSERT on
 * `<img>` markup in strings, which is the opposite of emitting one.
 */
const SCANNED_ROOTS = ['apps/storefront/src', 'packages/ui/src'];

/** A JSX `<img …>` / `<picture>` / `<source …>` element. */
const JSX_IMAGE_ELEMENT = /<\s*(img|picture|source)(?![A-Za-z0-9-])/;

/**
 * A comment line. These files talk ABOUT `<img>` constantly — the canon §7.6 exception, the CLS
 * rule, this very gate — and prose is not a render. Only code counts.
 */
const COMMENT_LINE = /^\s*(\/\/|\/\*|\*|\{\/\*)/;

function walk(directory: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(directory)) {
    if (entry === 'node_modules') continue;
    const full = join(directory, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (entry.endsWith('.tsx')) out.push(full);
  }
  return out;
}

function offenders(): { file: string; line: number; text: string }[] {
  const found: { file: string; line: number; text: string }[] = [];
  for (const root of SCANNED_ROOTS) {
    for (const file of walk(join(REPO_ROOT, root))) {
      const rel = relative(REPO_ROOT, file).split('\\').join('/');
      if (rel === IMAGE_COMPONENT) continue;
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((text, index) => {
        if (COMMENT_LINE.test(text)) return;
        if (JSX_IMAGE_ELEMENT.test(text)) {
          found.push({ file: rel, line: index + 1, text: text.trim() });
        }
      });
    }
  }
  return found;
}

describe('given the storefront and the design system, when every image render is enumerated', () => {
  it('then only ImageFrame emits an <img>, <picture> or <source> (phase 15e AC 6)', () => {
    const found = offenders();
    const report = found.map((hit) => `${hit.file}:${String(hit.line)} — ${hit.text}`).join('\n');
    expect(
      report,
      'A surface is hand-rolling an image element. Every image on this site goes through ' +
        '`ImageFrame` from @repo/ui (phase 15e §2.1): it reserves the box, it renders the designed ' +
        'placeholder motif when there is no usable source, it never emits an <img> with a dead ' +
        'src, and it keeps the alt text an attribute instead of painting it across the layout. ' +
        'Pass `sources` for <picture> negotiation rather than writing <source> by hand.',
    ).toBe('');
  });

  it('then the gate itself is live — it would catch a newly hand-rolled <img>', () => {
    // The guard's guard: if the pattern ever stops matching real JSX, the suite above goes green
    // for the wrong reason. These are the exact shapes the surfaces used before 15e.
    expect(JSX_IMAGE_ELEMENT.test('          <img')).toBe(true);
    expect(JSX_IMAGE_ELEMENT.test('<img src={x} alt="" />')).toBe(true);
    expect(JSX_IMAGE_ELEMENT.test('            <picture>')).toBe(true);
    expect(JSX_IMAGE_ELEMENT.test('              <source type="image/avif" />')).toBe(true);
    // …and that prose about images is not a render.
    expect(COMMENT_LINE.test(' * a raw <img> with a built URL was the old contract')).toBe(true);
    expect(COMMENT_LINE.test('   <img> would re-encode on the critical path */')).toBe(false);
    expect(JSX_IMAGE_ELEMENT.test(' * every image has real alt text')).toBe(false);
  });

  it('then the one sanctioned component really is the one that emits it', () => {
    const source = readFileSync(join(REPO_ROOT, IMAGE_COMPONENT), 'utf8');
    expect(JSX_IMAGE_ELEMENT.test(source)).toBe(true);
  });
});
