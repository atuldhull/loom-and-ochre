import 'server-only';

import { parseRunbookEntry, type RunbookEntry } from '@repo/core/runbook';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The Console Runbook loader (phase 34e §2.1/§2.3; NN-07, PERF-ADM-01/02).
 *
 * **The markdown is read HERE, on the server, at module load — never fetched at runtime and never
 * from Sanity.** This module is `server-only`, so `fs` and the raw `.md` files never enter the
 * client bundle; what crosses to the browser is the parsed, serialisable `RunbookEntry[]` the
 * layout hands the Help sheet as a prop. That is the "static import map" the spec asks for: a
 * build-time read, a client that carries data and no markdown parser (§4 perf).
 *
 * The entries live under `apps/console/content/runbook/`, **inside the Console app**, so they are
 * physically incapable of reaching `apps/storefront` (NN-07: the Runbook is not a fourth surface).
 * `scripts/check-runbook-coverage.ts` reads the same directory with the same core parser, so the
 * CI gate and the running Console can never disagree about what is documented.
 */

/** The console app runs with its own directory as CWD (see `env.ts`); CI/tests run from the repo
 *  root. Resolve against both so the one loader serves dev, build and the unit tests unchanged. */
function runbookDirectory(): string {
  const candidates = [
    path.join(process.cwd(), 'content', 'runbook'),
    path.join(process.cwd(), 'apps', 'console', 'content', 'runbook'),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (found === undefined) {
    // A build that cannot find its own help content is a build-time failure, never a silent empty
    // Runbook — the same posture the core parser takes on a malformed entry (§6).
    throw new Error(`The Runbook content directory was not found. Looked in: ${candidates.join(', ')}`);
  }
  return found;
}

function loadEntries(): readonly RunbookEntry[] {
  const directory = runbookDirectory();
  const files = fs
    .readdirSync(directory)
    .filter((name) => name.endsWith('.md'))
    .sort((a, b) => a.localeCompare(b));

  return Object.freeze(
    files.map((file) => {
      const id = file.slice(0, -'.md'.length);
      const raw = fs.readFileSync(path.join(directory, file), 'utf8');
      // `parseRunbookEntry` throws `RunbookEntryInvalidError` on a malformed entry — which fails the
      // build loudly rather than dropping a help page nobody would notice was missing.
      return parseRunbookEntry(id, raw);
    }),
  );
}

/** Every Runbook entry, parsed once at module load. The layout passes this to the Help sheet. */
export const RUNBOOK_ENTRIES: readonly RunbookEntry[] = loadEntries();
