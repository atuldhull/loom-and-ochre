import fs from 'node:fs';
import path from 'node:path';

/**
 * THE ONE-WRITE-PATH GUARD (phase 32c §2.5; `_context.md` §8 "The one write path", D4).
 *
 *     pnpm tsx scripts/check-one-write-path.ts [directory]
 *
 * **Every exported `async` function under the admin `actions/` tree must be produced by
 * `defineAction`.** A mutation that goes round the wrapper skips the session load, the mode
 * derivation, the capability check, the ownership check, the strict schema, the idempotency key
 * and — worst of all — the `AuditLog` row that canon §6 rule 8 says is written in the same
 * transaction or the mutation fails. There is no second way to write, and this is the check that
 * says so out loud, in CI, rather than in a reviewer's memory.
 *
 * Exit 0, silent, when the tree is clean. Exit 1 **naming the file and the symbol** when it is not.
 *
 * **A GUARD YOU HAVE NEVER WATCHED FAIL IS NOT A GUARD.** Plant
 * `export async function sneakyWrite() {}` in `apps/console/src/actions/product.ts`, run this,
 * watch it name `sneakyWrite`, then remove it. The directory argument exists so the guard can also
 * be pointed at a fixture tree from a spec.
 *
 * ── WHAT IS EXEMPT, AND WHY ──────────────────────────────────────────────────────────────────
 *
 * **`actions/_kernel/**`, `actions/_registry.ts`, `actions/_guard.ts`** — they ARE the kernel.
 * `defineAction` cannot be produced by `defineAction`, and `withAudit` is the ledger, not an
 * action (32b §2.4 named this exemption in advance).
 *
 * **The three phase-31 ceremony modules** (`admin-auth.ts`, `admin-recovery.ts`,
 * `admin-session.ts`). They are the admin DOOR: the passkey ceremonies, the recovery redemption
 * and the session revocations, and every one of them predates the kernel and calls
 * `assertAdminAction` on its first line — which is the same gate `defineAction` calls at step 1.
 * Routing the door through the kernel is impossible in the obvious direction, because the kernel's
 * step 1 IS the door. **The exemption is CHECKED, not granted:** each exempted ceremony module
 * must contain `assertAdminAction`, or the guard fails naming it. An allowlist nobody verifies is
 * a hole; an allowlist with a condition is a rule.
 *
 * **The storefront's `actions/`** is out of scope. It is the PUBLIC, anonymous write path (phase
 * 14e's `_mutation.ts` + the enquiry form), it writes its own `AuditLog` row as `STOREFRONT`, and
 * it has no admin session to gate. D4's "never a parallel write path" is about the OWNER's
 * mutations — Console and Studio calling the same action — and that is the tree this guard walks.
 */

const DEFAULT_ROOT = 'apps/console/src/actions';

const KERNEL_EXEMPT = ['_kernel', '_registry.ts', '_guard.ts'];

/**
 * Phase 31's ceremony modules. Each must contain `assertAdminAction` — see the header. Adding a
 * name here without that call in the file will fail the guard, on purpose.
 */
const CEREMONY_EXEMPT = ['admin-auth.ts', 'admin-recovery.ts', 'admin-session.ts'];

const GATE_CALL = 'assertAdminAction';

/**
 * An exported async function, in either of the two shapes TypeScript spells it:
 *
 *     export async function name(
 *     export const name = async (
 *
 * A regex rather than a TypeScript AST walk, deliberately: this guard has to be readable by the
 * stranger maintaining the shop at 11pm, and the two shapes above are the only two this codebase
 * writes. A third shape appearing is itself worth a conversation.
 */
const EXPORTED_ASYNC = [
  /^export\s+async\s+function\s+([A-Za-z0-9_$]+)/gm,
  /^export\s+const\s+([A-Za-z0-9_$]+)\s*(?::[^=]+)?=\s*async\b/gm,
];

const root = process.argv[2] ?? DEFAULT_ROOT;
const failures: string[] = [];

function listTypeScriptFiles(directory: string): string[] {
  const entries = fs.readdirSync(directory, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...listTypeScriptFiles(full));
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
      files.push(full);
    }
  }

  return files;
}

function relative(file: string): string {
  return path.relative(root, file).split(path.sep).join('/');
}

function isKernel(file: string): boolean {
  const rel = relative(file);
  return KERNEL_EXEMPT.some((exempt) => rel === exempt || rel.startsWith(`${exempt}/`));
}

function isCeremony(file: string): boolean {
  return CEREMONY_EXEMPT.includes(relative(file));
}

function exportedAsyncSymbols(source: string): string[] {
  const symbols: string[] = [];
  for (const pattern of EXPORTED_ASYNC) {
    pattern.lastIndex = 0;
    let match = pattern.exec(source);
    while (match !== null) {
      if (match[1] !== undefined) symbols.push(match[1]);
      match = pattern.exec(source);
    }
  }
  return symbols;
}

function main(): void {
  if (!fs.existsSync(root)) {
    process.stderr.write(`check-one-write-path: no such directory: ${root}\n`);
    process.exit(1);
  }

  for (const file of listTypeScriptFiles(root)) {
    const source = fs.readFileSync(file, 'utf8');

    if (isKernel(file)) continue;

    if (isCeremony(file)) {
      // The exemption is a CONDITION, not a permission slip.
      if (!source.includes(GATE_CALL)) {
        failures.push(
          `${file}: exempted as a phase-31 ceremony module, but it never calls ${GATE_CALL}(). ` +
            `An exempt action that does not reach the gate is exactly the hole this guard exists to close.`,
        );
      }
      continue;
    }

    for (const symbol of exportedAsyncSymbols(source)) {
      failures.push(
        `${file}: exported async function \`${symbol}\` is not produced by defineAction(). ` +
          `Every admin mutation goes through the one write path (_context.md §8, D4).`,
      );
    }
  }

  if (failures.length > 0) {
    process.stderr.write('check-one-write-path FAILED:\n');
    for (const failure of failures) process.stderr.write(`  - ${failure}\n`);
    process.exit(1);
  }
}

main();
