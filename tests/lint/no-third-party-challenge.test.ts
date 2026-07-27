import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Phase 14e §5 AC 8, run over the WHOLE tree: "grep the repo — no Turnstile, no hCaptcha, no
 * challenge script, anywhere".
 *
 * §19.11.2 names Cloudflare Turnstile for the contact form. FLOW-12.7 requires the public
 * origin's script inventory (PCI 6.4.3) to be UNCHANGED by this flow, §5.1.24 says "No CAPTCHA
 * (WCAG 3.3.8)", and _context.md §6.7 bans third-party script outright. We ship none — and a
 * grep in a phase report rots, while this test does not.
 *
 * Prose is allowed to NAME the thing it refuses (the phase file, the PRD, the reasoning comments
 * in core/spam/challenge.ts, and this test itself all do). What is forbidden is a REFERENCE:
 * an import, a script host, a site key, a widget class. So the assertion is on those.
 */

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

const SCAN_ROOTS = ['apps', 'packages', 'adapters', 'db', 'scripts', 'sanity'];
const EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs', '.css', '.json', '.html'];
const SKIP_DIRECTORIES = new Set(['node_modules', '.next', 'dist', 'coverage', 'test-results']);

/** A challenge REFERENCE, not a mention of one. */
const FORBIDDEN: readonly { pattern: RegExp; label: string }[] = [
  { pattern: /challenges\.cloudflare\.com/i, label: 'the Turnstile script host' },
  { pattern: /(js|newassets)\.hcaptcha\.com/i, label: 'an hCaptcha script host' },
  { pattern: /(www\.)?google\.com\/recaptcha/i, label: 'a reCAPTCHA script host' },
  { pattern: /\bcf-turnstile\b/i, label: 'the Turnstile widget class' },
  { pattern: /\b(g-recaptcha|h-captcha)\b/i, label: 'a CAPTCHA widget class' },
  {
    pattern: /(?:from|import|require\()\s*['"][^'"]*(turnstile|hcaptcha|recaptcha)[^'"]*['"]/i,
    label: 'an import of a challenge package',
  },
  {
    pattern: /\b(TURNSTILE|HCAPTCHA|RECAPTCHA)_[A-Z_]*(SITE|SECRET)_?KEY\b/,
    label: 'a challenge site/secret key',
  },
];

function walk(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRECTORIES.has(entry.name)) continue;
      out.push(...walk(path.join(dir, entry.name)));
    } else if (EXTENSIONS.some((extension) => entry.name.endsWith(extension))) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

describe('no third-party challenge anywhere in the repository (§5.1.24, FLOW-12.7)', () => {
  it('given every source file, then nothing references Turnstile, hCaptcha or reCAPTCHA', () => {
    const violations: string[] = [];
    for (const root of SCAN_ROOTS) {
      for (const file of walk(path.join(REPO_ROOT, root))) {
        const relative = path.relative(REPO_ROOT, file).replaceAll('\\', '/');
        fs.readFileSync(file, 'utf8')
          .split('\n')
          .forEach((line, index) => {
            for (const rule of FORBIDDEN) {
              if (rule.pattern.test(line))
                violations.push(`${relative}:${index + 1} — ${rule.label}`);
            }
          });
      }
    }
    expect(violations).toEqual([]);
  });

  it('given the env schema, then no challenge key is declared (a name in the schema invites a value)', () => {
    const source = fs.readFileSync(path.join(REPO_ROOT, 'packages/env/src/index.ts'), 'utf8');
    expect(source).not.toMatch(/turnstile|hcaptcha|recaptcha/i);
  });

  it('given the guard, then it actually has teeth', () => {
    const hostile = 'const s = "https://challenges.cloudflare.com/turnstile/v0/api.js";';
    expect(FORBIDDEN.some((rule) => rule.pattern.test(hostile))).toBe(true);
  });
});
