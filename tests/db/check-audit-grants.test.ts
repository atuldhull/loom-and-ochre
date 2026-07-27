import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * Phase 32b §2.5 / AC 3 — the append-only guard has TEETH.
 *
 * `scripts/check-audit-grants.ts` is spawned exactly as `pnpm check` and CI's `db` job run it:
 * once against `"AuditLog"` (exit 0, silent) and once against a table it must NOT pass on
 * (exit 1, naming the grant and the missing triggers). **A guard nobody has ever seen fail is a
 * guard nobody can trust.**
 *
 * `"Product"` is the deliberately-broken target and nothing is mutated to make it one: it
 * carries migration 0003's default-privileges `UPDATE` grant for `bua_app` and has no
 * `audit_log_immutable()` trigger, which is exactly correct for an ordinary business table. No
 * `GRANT` is issued and no trigger is dropped by this spec — the real ledger is never touched.
 *
 * It lives in `tests/db` and not `tests/ci` because it needs the real Postgres.
 */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const TSX_CLI = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const SCRIPT = path.join(REPO_ROOT, 'scripts', 'check-audit-grants.ts');

function runGuard(...args: string[]) {
  return spawnSync(process.execPath, [TSX_CLI, SCRIPT, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
}

describe('scripts/check-audit-grants.ts', () => {
  it('given the real "AuditLog", when the guard runs, then it exits 0 and says nothing', () => {
    const result = runGuard();

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('given a table that is not append-only, then it exits non-zero and names the grant', () => {
    const result = runGuard('Product');

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('holds UPDATE on "Product"');
    expect(result.stderr).toContain('audit_log_immutable()');
  });

  it('given a role that does not exist, then it fails loudly rather than passing quietly', () => {
    const result = runGuard('AuditLog', 'no_such_role_32b');

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('could not verify');
  });
});
