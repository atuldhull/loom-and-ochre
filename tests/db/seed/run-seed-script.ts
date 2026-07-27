import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Spawn a db/seed script exactly as its pnpm script runs it (tsx via the current Node),
 * from the repo root, with optional env overrides. dotenv in @repo/env never overwrites a
 * variable that is already set, so an override here wins over `.env`.
 */
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const TSX_CLI = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');

export function runSeedScript(
  script: 'index.ts' | 'reset.ts' | 'verify.ts',
  envOverrides: Record<string, string | undefined> = {},
) {
  // Not a config read: the whole parent environment is FORWARDED to the child process, the
  // same way pnpm itself would, so the child's own @repo/env parse stays the single reader.
  // eslint-disable-next-line no-restricted-properties
  const childEnv: Record<string, string | undefined> = { ...process.env, ...envOverrides };
  for (const [key, value] of Object.entries(envOverrides)) {
    if (value === undefined) delete childEnv[key];
  }
  return spawnSync(process.execPath, [TSX_CLI, path.join(REPO_ROOT, 'db', 'seed', script)], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    env: childEnv,
  });
}

/**
 * Postgres advisory-lock key (arbitrary, fixed) serializing the tests that deal in ABSOLUTE
 * human-code sequence positions across files. Burns only ever INCREASE a sequence, so the
 * ">= one past the seed" property tests in seed-human-codes.test.ts are safe against every
 * burner — except the phase 06b AC 2 exact-value tests in tests/db/human-codes.test.ts,
 * which REWIND piece/coa/edition sequences before re-running the seed's advance. Both sides
 * take `pg_advisory_xact_lock(SEED_SEQUENCE_LOCK_KEY)` so a mint can never land inside the
 * rewind window. (Absolute order_number_seq assertions stay confined to
 * tests/db/human-codes.test.ts itself — the 5b/5c trap.)
 */
export const SEED_SEQUENCE_LOCK_KEY = 66_002;

/**
 * The verify report minus its sequence-position lines. The report itself is byte-identical
 * across seed runs (AC 2) — but inside the test suite, tests/db/human-codes.test.ts is the
 * one file allowed to burn human-code sequences, and it runs in parallel with this one, so
 * comparing the sequence lines here would race it (phase 5a trap). Everything else — every
 * assertion, every count, every id digest — is compared byte-for-byte.
 */
export function withoutSequenceLines(report: string): string {
  return report
    .split('\n')
    .filter((line) => !line.startsWith('INFO sequence '))
    .join('\n');
}
