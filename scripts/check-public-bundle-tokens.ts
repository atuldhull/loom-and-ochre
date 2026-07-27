import fs from 'node:fs';
import path from 'node:path';

import {
  buildModuleGraph,
  collectRouteEntries,
  importChain,
  stripCommentsPreservingLines,
  toRelative,
} from './lib/module-graph';

/**
 * CI ASSERTION 2 of 3 (`SEC-201` part 3, `SEC-212`; canon §6 rule 7).
 *
 * A NARROWED token scan. Eight strings, chosen because each one can only be in the public
 * origin by mistake. It is deliberately NOT a scan for `passkey`: customers get passkeys
 * (canon §7.8), so that token would be red on day one — and a gate that is red on day one is
 * a gate somebody deletes.
 *
 * THIS IS THE ASSERTION A SHARED ENV SCHEMA BREAKS (`SEC-212`): the moment an admin variable
 * name enters `packages/env`, the storefront imports it and this scan finds it — in
 * `packages/env/src/index.ts`, by name.
 *
 * Two passes, both hard failures:
 *   1. SOURCE — every module reachable from a storefront route entry (the same walk assertion 1
 *      uses). This pass names the file, the line and the token. COMMENTS ARE BLANKED FIRST, and
 *      that is a requirement, not a softening: `packages/core/src/index.ts` carries the comment
 *      explaining why `admin-auth` is absent from the barrel — the comment phase 30c AC 8
 *      blesses by name — and it spells `ADMIN_GOOGLE_SUBJECT_ALLOWLIST` to do so. A comment is
 *      not in the bundle. Paste one of these tokens into a storefront component as CODE and
 *      this pass names the file and the line.
 *   2. BUILT — `apps/storefront/.next/static/**` (what ships to the browser) and
 *      `apps/storefront/.next/server/**` (what runs on the public origin), when a build is
 *      present. It cannot name a source file — a minified chunk has none — so it names the
 *      chunk, and pass 1 is what turns that into an address.
 *
 * Usage: `tsx scripts/check-public-bundle-tokens.ts [repoRoot]`. Exit 1 with file and token
 * named; exit 0 silent when clean.
 */

/**
 * Phase 30c §2.2's eight, plus **phase 31d AC-7's list** (the seven of its ten that 30c did not
 * already carry). Every one can only be on the public origin by mistake.
 *
 * **`passkey` IS STILL NOT ONE OF THEM, AND MUST NEVER BE** — customers get passkeys too (canon
 * §13.11 G7, the optional upgrade), so that token would be red on day one, and a gate that is red
 * on day one is a gate somebody deletes. AC-7 says so explicitly.
 *
 * `/setup` is the admin origin's first-run wall and is matched as a QUOTED path (see
 * `TOKEN_PATTERNS`), because the bare substring also occurs inside Next's own
 * `adapter/setup-node-env` module in every server chunk of every build.
 */
const TOKENS = [
  'OWNER_CONSOLE',
  'OWNER_STUDIO',
  'ADMIN_GOOGLE_SUBJECT_ALLOWLIST',
  'adminLockdown',
  'AdminCredential',
  'ADMIN_STEPUP_TTL_MINUTES',
  'PAGE-ADM-',
  '__Host-admin_session',
  // ---- Phase 31d AC-7. -----------------------------------------------------------------------
  'WEBAUTHN_RP_ID',
  'RECOVERY_CODE_PEPPER',
  'evaluateAdminAction',
  'assertAdminAction',
  'admin.registerPasskey',
  'admin.redeemRecoveryCode',
  '/setup',
  'AdminRecoveryCode',
] as const;

/**
 * THE ACKNOWLEDGED EXCEPTIONS, and both are structural, not a preference.
 *
 * `db/schema/admin.ts` declares the `AdminCredential` and (phase 31d) `AdminRecoveryCode` TABLES. It is reachable from the public
 * app because `db/schema/payments.ts` and `db/schema/ops.ts` declare `deletedBy` / actor
 * foreign keys against `adminUser`, so any storefront read of the schema pulls the admin table
 * DEFINITIONS in with it. That is a table name in a Drizzle builder — no auth logic, no
 * secret, no allowlist, no cookie — and removing it would mean restructuring the foreign-key
 * graph of the whole database, which phase 30c is not licensed to do. It is pinned to ONE file
 * and ONE token here so that the same string anywhere else is still a failure, and so that the
 * exception is visible in review rather than silently absent from the token list.
 */
const SOURCE_EXCEPTIONS: Readonly<Record<string, readonly string[]>> = {
  'db/schema/admin.ts': ['AdminCredential', 'AdminRecoveryCode'],
};

/** The same exception in the built output, where a chunk cannot be attributed to a file. */
const BUILT_SERVER_EXCEPTIONS: readonly string[] = ['AdminCredential', 'AdminRecoveryCode'];

/**
 * Tokens whose BARE SUBSTRING is ambiguous, matched precisely instead.
 *
 * `/setup` is the admin origin's first-run wall. It is also, as a substring, inside
 * `next/dist/build/adapter/setup-node-env.external.js` — a framework bootstrap module that appears
 * in every server chunk and every file-trace manifest of every Next app ever built. A scan that
 * is red on every build is a scan somebody deletes, which is the exact failure mode AC-7 warns
 * about for `passkey`. Our route is only ever written as a QUOTED path, so the quotes are the
 * discriminator — and an admin path pasted into a storefront `<Link>` still fails.
 */
const TOKEN_PATTERNS: Readonly<Record<string, RegExp>> = {
  '/setup': /["'`]\/setup["'`]/,
};

/** `true` when `text` really carries `token`, honouring the precise patterns above. */
function containsToken(text: string, token: string): boolean {
  const pattern = TOKEN_PATTERNS[token];
  return pattern === undefined ? text.includes(token) : pattern.test(text);
}

const root = path.resolve(process.argv[2] ?? '.');
const storefront = path.join(root, 'apps', 'storefront');
const failures: string[] = [];

// --- Pass 1: the reachable source graph ------------------------------------------------------
const entries = collectRouteEntries(storefront);
if (entries.length === 0) {
  failures.push(
    `No route entries found under ${toRelative(root, storefront)}/src/app — refusing to pass a scan that scanned nothing.`,
  );
}
const graph = buildModuleGraph(root, entries, new Map([['@/', path.join(storefront, 'src')]]));

for (const file of graph.files) {
  const relative = toRelative(root, file);
  const allowed = SOURCE_EXCEPTIONS[relative] ?? [];
  const lines = stripCommentsPreservingLines(fs.readFileSync(file, 'utf8')).split('\n');
  lines.forEach((line, index) => {
    for (const token of TOKENS) {
      if (allowed.includes(token) || !containsToken(line, token)) continue;
      const chain = importChain(graph, root, file);
      failures.push(
        `${relative}:${index + 1} — "${token}" is reachable from the public origin (SEC-201, SEC-212).\n    ${chain.join('\n      → ')}`,
      );
    }
  });
}

// --- Pass 2: the built public bundle ---------------------------------------------------------
const SCANNED_BUILD_EXTENSIONS = ['.js', '.mjs', '.cjs', '.json', '.html', '.rsc', '.css', '.txt'];

function walkBuild(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      // `cache/` and `dev/` are not the shipped bundle; `.map` files are not served.
      if (entry.name === 'cache' || entry.name === 'dev') continue;
      out.push(...walkBuild(full));
    } else if (
      SCANNED_BUILD_EXTENSIONS.includes(path.extname(entry.name)) &&
      !entry.name.endsWith('.map')
    ) {
      out.push(full);
    }
  }
  return out;
}

function scanBuildDirectory(dir: string, tokens: readonly string[]): void {
  for (const file of walkBuild(dir)) {
    const contents = fs.readFileSync(file, 'utf8');
    for (const token of tokens) {
      if (!containsToken(contents, token)) continue;
      failures.push(
        `${toRelative(root, file)} — the BUILT public bundle contains "${token}" (SEC-201). Pass 1 above names the source file; if it does not, the import arrived through node_modules.`,
      );
    }
  }
}

scanBuildDirectory(path.join(storefront, '.next', 'static'), TOKENS);
scanBuildDirectory(
  path.join(storefront, '.next', 'server'),
  // See BUILT_SERVER_EXCEPTIONS: the Drizzle table name is structural on the server side and
  // is pinned to one source file by pass 1. Nothing is exempt in the browser bundle.
  TOKENS.filter((token) => !BUILT_SERVER_EXCEPTIONS.includes(token)),
);

if (failures.length > 0) {
  console.error('Admin tokens found on the public origin:');
  for (const failure of failures) console.error(`  ${failure}`);
  process.exit(1);
}
