import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * Phase 9b AC 9: the copy-lint has teeth. The script is spawned exactly as `pnpm lint` runs
 * it, against two deliberately-illegal fixture trees (exit 1, offender named by file:line)
 * and against the real tree (exit 0, silent). If someone later weakens the rule list, these
 * tests are what turns red (the money-checks pattern).
 */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const TSX_CLI = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const FIXTURES = path.join(REPO_ROOT, 'tests', 'fixtures', 'copy-lint');

function runScript(root?: string) {
  const args = [TSX_CLI, path.join(REPO_ROOT, 'scripts', 'check-copy-lint.ts')];
  if (root !== undefined) args.push(root);
  return spawnSync(process.execPath, args, { cwd: REPO_ROOT, encoding: 'utf8' });
}

describe('check-copy-lint.ts (FR-PDP-005, AC-PDP-09, phase 9b criterion 2)', () => {
  it('given a planted "SAVE 20%" in a PDP component, when linted, then it exits 1 and names file and line', () => {
    const result = runScript(path.join(FIXTURES, 'planted-save'));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('SAVE');
    expect(result.stderr).toMatch(/price\.tsx:\d+/);
  });

  it('given a planted literal "Small batch" in ui/pdp/, when linted, then it exits 1 — badge copy lives in core/catalog/badge.ts alone', () => {
    const result = runScript(path.join(FIXTURES, 'planted-badge'));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Small batch');
    expect(result.stderr).toMatch(/buy-box\.tsx:\d+/);
  });

  it('given the real tree, when linted, then it exits 0 with no output', () => {
    const result = runScript();
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });
});
