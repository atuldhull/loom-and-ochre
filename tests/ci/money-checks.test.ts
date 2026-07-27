import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * AC 14: the two money CI guards have teeth. Each script is spawned exactly as CI runs it,
 * against a deliberately-illegal fixture tree (exit 1, offender named) and against the real
 * tree (exit 0, silent). If someone later weakens a script, these tests are what turns red.
 */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const TSX_CLI = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const FIXTURES = path.join(REPO_ROOT, 'tests', 'fixtures', 'money-checks');

function runScript(script: string, root?: string) {
  const args = [TSX_CLI, path.join(REPO_ROOT, 'scripts', script)];
  if (root !== undefined) args.push(root);
  return spawnSync(process.execPath, args, { cwd: REPO_ROOT, encoding: 'utf8' });
}

describe('check-money-columns.ts (GATE-06, NFR-ARCH-003)', () => {
  it('given the bad-column fixture, when scanned, then it exits 1 and names file, line and column', () => {
    const result = runScript('check-money-columns.ts', path.join(FIXTURES, 'bad-column'));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('priceMinor');
    expect(result.stderr).toMatch(/bad\.ts:\d+/);
    expect(result.stderr).toMatch(/0001_bad\.sql:\d+/);
  });

  it('given the real tree, when scanned, then it exits 0 with no output', () => {
    const result = runScript('check-money-columns.ts');
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });
});

describe('check-money-signatures.ts (NFR-ARCH-003)', () => {
  it('given the bad-signature fixture, when scanned, then it exits 1 and names the symbol', () => {
    const result = runScript('check-money-signatures.ts', path.join(FIXTURES, 'bad-signature'));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('total');
    expect(result.stderr).toMatch(/index\.ts:\d+/);
  });

  it('given the real tree, when scanned, then it exits 0 with no output — the -1|0|1 union and CURRENCY_EXPONENT are not violations', () => {
    const result = runScript('check-money-signatures.ts');
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });
});
