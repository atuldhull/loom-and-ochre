import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { scanActions } from '../../scripts/security/rate-limit-coverage';

/**
 * Phase 49B §6 — the rate-limit coverage lint (`scripts/security/rate-limit-coverage.ts`), run
 * against fixture action trees. A GUARD YOU HAVE NEVER WATCHED FAIL IS NOT A GUARD: this proves it
 * fails (naming the file) on a public write with no `rateLimit` descriptor, and passes on the same
 * write once the descriptor is restored.
 *
 * Fixtures are written to a temp dir at runtime — never committed under `apps/`, where the REAL lint
 * (and tsc) would pick them up.
 */

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rl-coverage-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const GUARDED_BODY = `await enforce('CONTACT', { IP: ip });`;

function writeAction(name: string, spec: string): void {
  fs.writeFileSync(
    path.join(dir, name),
    `export async function ${name.replace('.ts', '')}() {\n  ${GUARDED_BODY}\n  return mutation(${spec}, async () => {});\n}\n`,
    'utf8',
  );
}

describe('a public write with no rateLimit descriptor fails by name', () => {
  it('names the file and the omission', () => {
    writeAction('bad-action.ts', `{ name: 'x', capability: 'public', schema: S }`);
    const failures = scanActions(dir);
    expect(failures.length).toBeGreaterThan(0);
    const forFile = failures.filter((f) => f.file.endsWith('bad-action.ts'));
    expect(forFile.length).toBeGreaterThan(0);
    expect(forFile[0]?.message).toContain('rateLimit');
  });
});

describe('restoring the rateLimit descriptor makes it pass', () => {
  it('a write with rateLimit + enforce is clean', () => {
    writeAction('good-action.ts', `{ name: 'x', capability: 'public', schema: S, rateLimit: 'CONTACT' }`);
    expect(scanActions(dir)).toEqual([]);
  });
});

describe('an unknown rateLimit value is rejected', () => {
  it('a descriptor that is not a WriteEndpoint fails', () => {
    writeAction('typo-action.ts', `{ name: 'x', capability: 'public', schema: S, rateLimit: 'CONTAKT' }`);
    const failures = scanActions(dir);
    expect(failures.some((f) => f.message.includes('CONTAKT'))).toBe(true);
  });
});

describe('a write that declares its limit but never calls enforce fails', () => {
  it('names the missing guard', () => {
    fs.writeFileSync(
      path.join(dir, 'declared-only.ts'),
      `export async function declaredOnly() {\n  return mutation({ name: 'x', capability: 'public', schema: S, rateLimit: 'CONTACT' }, async () => {});\n}\n`,
      'utf8',
    );
    const failures = scanActions(dir);
    expect(failures.some((f) => f.message.includes('enforce'))).toBe(true);
  });
});

describe('underscore-prefixed kernel/plumbing files are exempt', () => {
  it('a _mutation-like file with a bare mutation() definition is not flagged', () => {
    fs.writeFileSync(
      path.join(dir, '_mutation.ts'),
      `export function createMutation() { return function mutation(spec, handler) { return spec; }; }\n`,
      'utf8',
    );
    expect(scanActions(dir)).toEqual([]);
  });
});
