import { register } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { coveredActionNames, parseRunbookEntry, uncoveredGuardedActions } from '@repo/core/runbook';

/**
 * THE RUNBOOK COVERAGE GATE (phase 34e §2.4; NFR-OPS-001, AC-3/AC-4/AC-5).
 *
 *     pnpm ci:runbook            # or: pnpm tsx scripts/check-runbook-coverage.ts
 *
 * **Every GUARDED admin action must be documented in the Runbook**, or this build goes red naming
 * the gap. A guarded action is one the server demands a typed confirmation, a fresh passkey
 * step-up and an owner alert for — changing a price, deleting a Piece, unlocking the studio. Those
 * are exactly the actions a non-technical owner most needs a plain-language "how do I…" for, and
 * the ones most dangerous to leave undocumented.
 *
 * **It reads the LIVE registry, never a hand-written list.** It imports the Console's
 * `defineAction` modules (which register themselves on load), asks `listActions()` for every
 * registered action, filters to `spec.guarded`, and asserts each appears in some entry's `covers`.
 * That is why it bites on an action added LATER with no edit to this script (AC-4): a new
 * `defineAction({ guarded: true })` anywhere under `apps/console/src/actions/` is picked up the
 * moment the directory is imported.
 *
 * **A GUARD YOU HAVE NEVER WATCHED FAIL IS NOT A GUARD.** Delete
 * `apps/console/content/runbook/change-a-price.md` and run this: it exits non-zero and names
 * `product.updatePrice`. Restore it; it goes green.
 *
 * ── server-only, under tsx ────────────────────────────────────────────────────────────────────
 * The action modules correctly carry `import 'server-only'` (and their `server/*` dependencies
 * reach for Next internals), which throw outside a request scope. This script registers a
 * resolution hook that maps those fenced specifiers to an empty module — exactly as
 * `vitest.config.ts` aliases `server-only` for the `actions` project — so a build-time CI script
 * can enumerate the registry. The real fence is still the Next build.
 */

// The hook must be registered BEFORE the action modules load, so every action import below is
// dynamic and happens inside `main()`, after this call.
register('./lib/registry-stub-loader.mjs', import.meta.url);

const ACTIONS_DIR = path.resolve(import.meta.dirname, '../apps/console/src/actions');
const RUNBOOK_DIR = path.resolve(import.meta.dirname, '../apps/console/content/runbook');

/** Import every action module so its `defineAction` calls register. Non-`_` `.ts` files only:
 *  `_kernel`, `_registry`, `_guard` are the kernel, and `*.test.ts` are specs. Reading the whole
 *  directory is what makes the gate future-proof — a new action file needs no edit here. */
async function registerAllActions(): Promise<void> {
  const files = fs
    .readdirSync(ACTIONS_DIR, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.endsWith('.ts') &&
        !entry.name.endsWith('.test.ts') &&
        !entry.name.startsWith('_'),
    )
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  for (const file of files) {
    // A file:// URL, not a bare path — the ESM loader rejects a Windows `d:\…` path.
    await import(pathToFileURL(path.join(ACTIONS_DIR, file)).href);
  }
}

/** Read and parse every Runbook entry. A malformed entry throws (build-time failure, never a
 *  silent drop — §6), which correctly fails this gate too. */
function loadRunbookEntries() {
  if (!fs.existsSync(RUNBOOK_DIR)) {
    process.stderr.write(`check-runbook-coverage FAILED: no Runbook directory at ${RUNBOOK_DIR}\n`);
    process.exit(1);
  }
  return fs
    .readdirSync(RUNBOOK_DIR)
    .filter((name) => name.endsWith('.md'))
    .map((name) => parseRunbookEntry(name.slice(0, -'.md'.length), fs.readFileSync(path.join(RUNBOOK_DIR, name), 'utf8')));
}

async function main(): Promise<void> {
  await registerAllActions();
  const { listActions } = await import('@repo/core/actions');
  const actions = listActions();

  // Integrity guard: if the imports registered nothing, the gate would pass vacuously — which is
  // worse than a red build. An empty registry means the import step is broken, not that the shop
  // has no guarded actions.
  if (actions.length === 0) {
    process.stderr.write(
      'check-runbook-coverage FAILED: the action registry is empty — the action modules did not ' +
        'register. This gate cannot verify coverage against an empty registry.\n',
    );
    process.exit(1);
  }

  const entries = loadRunbookEntries();
  const covered = coveredActionNames(entries);
  const uncovered = uncoveredGuardedActions(actions, covered);

  if (uncovered.length > 0) {
    const guardedCount = actions.filter((action) => action.guarded).length;
    process.stderr.write(
      'check-runbook-coverage FAILED — a guarded admin action has no Runbook entry (NFR-OPS-001).\n' +
        'Add a `content/runbook/*.md` entry whose `covers:` names each of these, in her voice:\n',
    );
    for (const name of uncovered) process.stderr.write(`  - ${name}\n`);
    process.stderr.write(
      `(${String(uncovered.length)} of ${String(guardedCount)} guarded actions undocumented.)\n`,
    );
    process.exit(1);
  }

  const guardedCount = actions.filter((action) => action.guarded).length;
  process.stdout.write(
    `Runbook coverage holds: all ${String(guardedCount)} guarded actions are documented ` +
      `across ${String(entries.length)} entries.\n`,
  );
}

void main().catch((error: unknown) => {
  process.stderr.write(`check-runbook-coverage FAILED: ${String(error)}\n`);
  process.exit(1);
});
