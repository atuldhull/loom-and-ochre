import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * Phase 4d acceptance criterion 2 — the framework-free line, proven on the real tree, not
 * just on the lint rule (tests/lint-boundary.test.ts proves the rule fires; THIS proves the
 * tree is clean): no file under core/ imports the ORM, the db package, the driver or a
 * vendor SDK (_context.md §3/§8 — a vendor's name appears in adapters/ and nowhere else),
 * and `any` appears nowhere in core/catalog (canon §7.5).
 *
 * Failures name the offending file and line.
 */

const CORE_SRC = fileURLToPath(new URL('../../packages/core/src', import.meta.url));

// Module specifiers core/ may never name: the ORM, the db layer, the driver, the frameworks
// and every locked vendor (_context.md §3).
const FORBIDDEN_SPECIFIERS: readonly RegExp[] = [
  /^drizzle-orm(\/|$)/,
  /^@neondatabase\//,
  /^@repo\/db(\/|$)/,
  /^db\//,
  /(^|\/)\.\.\/db\//, // a relative path that climbs out of core/ into db/
  /^next(\/|$)/,
  /^react(-dom)?(\/|$)/,
  /^ws$/,
  /^(razorpay|stripe|@stripe\/.*|shiprocket|cloudinary|@cloudinary\/.*|@sanity\/.*|sanity|next-sanity|resend|@react-email\/.*|@upstash\/.*|upstash|posthog|posthog-js|posthog-node|inngest|@inngest\/.*|@sentry\/.*|@better-auth\/.*|better-auth)(\/|$)/,
];

// The `any` ban in core/catalog, as phase 4d §7.3 greps it, plus the array form.
const ANY_PATTERNS: readonly RegExp[] = [/: any\b/, /\bas any\b/, /<any[>,\s]/, /\bany\[\]/];

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

/** Every module specifier a line mentions: static import/export-from, bare, and dynamic. */
function specifiersOf(line: string): string[] {
  const out: string[] = [];
  for (const match of line.matchAll(
    /(?:from\s+|import\s+|import\(\s*|require\(\s*)['"]([^'"]+)['"]/g,
  )) {
    const specifier = match[1];
    if (specifier !== undefined) out.push(specifier);
  }
  return out;
}

describe('core/ purity (phase 4d criterion 2)', () => {
  const files = walk(CORE_SRC);

  it('given every file under core/, when its import lines are read, then none names drizzle-orm, db/, @neondatabase or a vendor SDK', () => {
    const violations: string[] = [];
    for (const file of files) {
      const rel = path.relative(CORE_SRC, file).replaceAll('\\', '/');
      const lines = fs.readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, index) => {
        for (const specifier of specifiersOf(line)) {
          if (FORBIDDEN_SPECIFIERS.some((pattern) => pattern.test(specifier))) {
            violations.push(`${rel}:${index + 1} imports '${specifier}'`);
          }
        }
      });
    }
    expect(violations).toEqual([]);
  });

  it('given every file under core/catalog, when its text is read, then `any` appears nowhere', () => {
    const violations: string[] = [];
    for (const file of files) {
      const rel = path.relative(CORE_SRC, file).replaceAll('\\', '/');
      if (!rel.startsWith('catalog/')) continue;
      const lines = fs.readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, index) => {
        if (ANY_PATTERNS.some((pattern) => pattern.test(line))) {
          violations.push(`${rel}:${index + 1} — ${line.trim()}`);
        }
      });
    }
    expect(violations).toEqual([]);
  });

  it('given the core/ tree, when walked, then core/catalog exists and is non-empty (the guard guards something)', () => {
    const catalogFiles = files.filter((file) =>
      path.relative(CORE_SRC, file).replaceAll('\\', '/').startsWith('catalog/'),
    );
    expect(catalogFiles.length).toBeGreaterThanOrEqual(3); // types.ts, ports.ts, errors.ts + index
  });
});
