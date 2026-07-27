import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

/**
 * Phase 34e §6 — THE RUNBOOK COVERAGE GATE HAS TEETH (AC-3, AC-4).
 *
 * The script is spawned exactly as `pnpm check` / `pnpm ci:runbook` run it: once against the real
 * tree (exit 0), once with a real entry removed (exit 1, naming the uncovered guarded action), once
 * with a NEW guarded action planted and NO edit to the script (exit 1 — the proof it reads the
 * registry, not a list), and once with an UNGUARDED action planted (exit 0 — §6).
 *
 * Every plant is removed in a `finally`, and `afterEach` restores again belt-and-braces, so nothing
 * survives the run and nothing can reach a commit.
 */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const TSX_CLI = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const SCRIPT = path.join(REPO_ROOT, 'scripts', 'check-runbook-coverage.ts');

const PRICE_ENTRY = path.join(REPO_ROOT, 'apps', 'console', 'content', 'runbook', 'change-a-price.md');
const ACTIONS_DIR = path.join(REPO_ROOT, 'apps', 'console', 'src', 'actions');
/** A NON-underscore action file, so the gate's directory import picks it up with no script edit. */
const FIXTURE_ACTION = path.join(ACTIONS_DIR, 'zz-runbook-gate-fixture.ts');

function runGate() {
  return spawnSync(process.execPath, [TSX_CLI, SCRIPT], { cwd: REPO_ROOT, encoding: 'utf8' });
}

/** A self-contained `defineAction` fixture. `guarded` is the one knob the two cases flip. */
function fixtureAction(guarded: boolean): string {
  return [
    "import { z } from 'zod';",
    "import { defineAction } from './_kernel/define-action';",
    'const Schema = z.object({ idempotencyKey: z.string(), reason: z.string() }).strict();',
    'export const runbookGateFixture = defineAction({',
    "  id: 'gate.runbookFixture',",
    "  capability: 'catalogue.write',",
    `  guarded: ${String(guarded)},`,
    '  reasonRequired: true,',
    '  studio: false,',
    '  undoable: false,',
    "  auditEntity: 'Product',",
    '  versioned: false,',
    '  schema: Schema,',
    "  handler: () => Promise.resolve({ before: null, after: {}, entity: {}, entityId: 'x' }),",
    '});',
    '',
  ].join('\n');
}

const restorers: (() => void)[] = [];

afterEach(() => {
  while (restorers.length > 0) restorers.pop()?.();
});

/** Remove `file`, run `body`, and put the original bytes back whatever happens. */
function withRemoved<T>(file: string, body: () => T): T {
  const original = fs.readFileSync(file, 'utf8');
  const restore = (): void => {
    if (!fs.existsSync(file)) fs.writeFileSync(file, original);
  };
  restorers.push(restore);
  try {
    fs.rmSync(file);
    return body();
  } finally {
    restore();
  }
}

/** Create `file` with `content`, run `body`, and delete it whatever happens. */
function withCreated<T>(file: string, content: string, body: () => T): T {
  const restore = (): void => {
    if (fs.existsSync(file)) fs.rmSync(file);
  };
  restorers.push(restore);
  try {
    fs.writeFileSync(file, content);
    return body();
  } finally {
    restore();
  }
}

describe('check-runbook-coverage: given the shop, when a guarded action is undocumented, then red', () => {
  it('exits 0 on the real tree — every guarded action is documented (AC-5)', () => {
    const result = runGate();
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Runbook coverage holds');
  });

  it('exits 1 naming the uncovered action when its entry is deleted (AC-3)', () => {
    withRemoved(PRICE_ENTRY, () => {
      const result = runGate();
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('product.updatePrice');
    });
  });

  it('exits 1 on a NEW guarded action with NO edit to the script (AC-4 — it reads the registry)', () => {
    withCreated(FIXTURE_ACTION, fixtureAction(true), () => {
      const result = runGate();
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('gate.runbookFixture');
    });
  });

  it('exits 0 for an UNGUARDED action with no entry (§6 — only guarded actions are required)', () => {
    withCreated(FIXTURE_ACTION, fixtureAction(false), () => {
      const result = runGate();
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('Runbook coverage holds');
    });
  });
});
