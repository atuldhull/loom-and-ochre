import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Phase 31d AC-7 — **nothing leaks out** (`SEC-201`, `SEC-212`; canon §6 rule 7).
 *
 * The scan itself is `scripts/check-public-bundle-tokens.ts`, which runs in `pnpm check` on every
 * commit; this spec is the thing that stops the LIST from quietly shrinking. It asserts that every
 * one of AC-7's ten strings is in that list, then runs the real script and requires it to pass —
 * so a token deleted from the script fails here, and a leak fails there.
 *
 * **`passkey` IS NOT SCANNED FOR, AND MUST NEVER BE.** Customers have passkeys too (canon §13.11
 * G7 — the optional upgrade), so that token would be red on day one; AC-7 says so in as many
 * words, and a gate that is red on day one is a gate somebody deletes.
 */

const repoRoot = path.resolve(import.meta.dirname, '..', '..');

/** AC-7's list, verbatim. */
const AC7_TOKENS = [
  '__Host-admin_session',
  'ADMIN_GOOGLE_SUBJECT_ALLOWLIST',
  'WEBAUTHN_RP_ID',
  'RECOVERY_CODE_PEPPER',
  'evaluateAdminAction',
  'assertAdminAction',
  'admin.registerPasskey',
  'admin.redeemRecoveryCode',
  '/setup',
  'AdminRecoveryCode',
] as const;

const scriptPath = path.join(repoRoot, 'scripts', 'check-public-bundle-tokens.ts');

describe('AC-7 — the public origin carries no admin string', () => {
  it('given the CI scan, when its token list is read, then every one of AC-7’s ten strings is in it', () => {
    const source = fs.readFileSync(scriptPath, 'utf8');
    const tokenBlock = /const TOKENS = \[(?<body>[\s\S]*?)\] as const;/.exec(source)?.groups?.body;
    expect(tokenBlock).toBeDefined();

    for (const token of AC7_TOKENS) {
      expect(String(tokenBlock)).toContain(`'${token}'`);
    }
  });

  it('given the CI scan, when its token list is read, then it does NOT scan for “passkey” (AC-7)', () => {
    const source = fs.readFileSync(scriptPath, 'utf8');
    const tokenBlock = String(
      /const TOKENS = \[(?<body>[\s\S]*?)\] as const;/.exec(source)?.groups?.body,
    );
    expect(tokenBlock).not.toContain("'passkey'");
    expect(tokenBlock).not.toContain('"passkey"');
  });

  it('given the storefront source and any build output, when the scan runs, then it finds nothing', () => {
    // Exits 0 silently when clean, 1 with the file, line and token when not.
    const output = execFileSync('node', ['--import', 'tsx', scriptPath, repoRoot], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    expect(output.trim()).toBe('');
  });

  /**
   * AC-7's tail: `RECOVERY_CODE_HASH_LIST` is a DEAD env var. Canon #43 replaced it with the
   * `AdminRecoveryCode` table, so that Aarti can regenerate her codes at 11pm without a deploy
   * (NN-07). Nothing may read it, parse it or declare it.
   *
   * **Comments are exempt, deliberately** — the same ruling `check-public-bundle-tokens.ts` makes
   * for its own source pass. Two comments (`db/schema/admin.ts` and migration 0009) say "this
   * table replaces `RECOVERY_CODE_HASH_LIST`", which is precisely the sentence a maintainer needs
   * at 11pm; deleting the words to satisfy a grep would delete the reasoning and change nothing
   * about the build.
   */
  it('given the repository, when RECOVERY_CODE_HASH_LIST is searched for, then no CODE line mentions it', () => {
    const hits: string[] = [];
    const skip = new Set(['node_modules', '.next', '.git', 'coverage', 'dist', '.turbo']);
    const selfPath = path.relative(repoRoot, import.meta.filename);

    const isComment = (line: string): boolean =>
      /^\s*(\/\/|\/\*|\*|--)/.test(line) || line.includes('* ');

    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (skip.has(entry.name)) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
          continue;
        }
        if (!/\.(ts|tsx|js|mjs|cjs|json|sql|css)$/.test(entry.name)) continue;
        const relative = path.relative(repoRoot, full);
        if (relative === selfPath) continue;

        fs.readFileSync(full, 'utf8')
          .split('\n')
          .forEach((line, index) => {
            if (!line.includes('RECOVERY_CODE_HASH_LIST') || isComment(line)) return;
            hits.push(`${relative}:${String(index + 1)}`);
          });
      }
    };
    walk(repoRoot);

    expect(hits).toStrictEqual([]);
  });
});
