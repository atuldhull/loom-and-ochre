import { describe, expect, it } from 'vitest';

import { runSeedScript } from './run-seed-script';

/**
 * Phase 06a AC 3: `db:reset` drops the whole schema, so it refuses — exit 1, before
 * touching anything — unless BOTH NODE_ENV !== 'production' AND (the host is local OR
 * DB_RESET_ALLOWED === 'true'). The refusal happens before any database client is even
 * constructed, so "writes nothing" holds by construction; these tests pin the exit code
 * and the honest message.
 */
describe('db:reset guard (AC 3)', () => {
  it(
    'given a non-local DATABASE_URL_UNPOOLED and no DB_RESET_ALLOWED, when reset runs, then it exits 1 and writes nothing',
    { timeout: 60_000 },
    () => {
      const result = runSeedScript('reset.ts', {
        DATABASE_URL_UNPOOLED: 'postgresql://bua:bua@db.example.com:5432/bua',
        DB_RESET_ALLOWED: undefined,
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('db:reset refused');
      expect(result.stderr).toContain('Nothing was touched');
      // The happy path's completion line never printed — no drop, no replay.
      expect(result.stdout).not.toContain('replayed');
    },
  );

  it(
    'given NODE_ENV=production, when reset runs, then it exits 1 unconditionally — even with a local host and the opt-in set',
    { timeout: 60_000 },
    () => {
      const result = runSeedScript('reset.ts', {
        NODE_ENV: 'production',
        DB_RESET_ALLOWED: 'true',
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('db:reset refused: NODE_ENV is production');
      expect(result.stdout).not.toContain('replayed');
    },
  );
});
