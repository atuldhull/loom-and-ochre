import fs from 'node:fs';
import path from 'node:path';

import { isWriteEndpoint } from '@repo/core/rate-limit';

/**
 * THE RATE-LIMIT COVERAGE GUARD (phase 49B §2.3; PRD §19.11 / §19.11.1, SEC-23).
 *
 *     pnpm tsx scripts/security/rate-limit-coverage.ts [directory]
 *     pnpm ci:security
 *
 * **Every public write on the storefront origin must declare its rate-limit endpoint AND reach the
 * one guard, `enforce(...)`.** The storefront's public actions are NOT in `ADMIN_ACTION_REGISTRY`
 * (that is the admin write path — phase 49B §1.1 #2); they are plain server actions under
 * `apps/storefront/src/actions/**`. So there is no registry to read a descriptor off — this guard
 * WALKS that tree instead, and fails the build for any write that forgot its limit.
 *
 * WHAT COUNTS AS A WRITE: a call to the storefront write path, `mutation({ … })`, with an inline
 * spec object. Every such spec MUST carry `rateLimit: '<WriteEndpoint>'` (a required field on
 * `MutationSpec`, so the compiler already refuses to omit it — this guard is the belt to that
 * suspenders, and the thing a human can watch fail). And the file that defines the write MUST
 * contain an `enforce(` call, so the descriptor cannot be present while the guard is quietly
 * missing from the body.
 *
 * WHAT IS EXEMPT: files whose name starts with `_` (`_mutation.ts` is the kernel that DEFINES
 * `mutation`; `_request-context.ts` is request plumbing) — exactly as `check-one-write-path.ts`
 * exempts its kernel. A pure transport that only DELEGATES to a write (e.g. `enquiry.ts`'s
 * `submitEnquiry` → `createEnquiry`) contains no `mutation({ … })` call and is therefore not a
 * write here; the write it delegates to is guarded in its own file.
 *
 * Exit 0, silent, when the tree is clean. Exit 1 **naming the file and the endpoint/omission** when
 * it is not. **A GUARD YOU HAVE NEVER WATCHED FAIL IS NOT A GUARD:** delete `rateLimit: 'CONTACT'`
 * from `apps/storefront/src/actions/enquiry-create.ts`, run this, watch it name the file, restore.
 */

const DEFAULT_ROOT = 'apps/storefront/src/actions';

export type CoverageFailure = { readonly file: string; readonly message: string };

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

/** `mutation( {  …balanced…  } ` — the spec object of one write-path call. */
function specObjectsIn(source: string): string[] {
  const specs: string[] = [];
  const opener = /\bmutation\s*\(\s*\{/g;
  let match = opener.exec(source);
  while (match !== null) {
    // Walk from the `{` we just matched, balancing braces, to capture the whole spec literal.
    const start = match.index + match[0].length - 1; // index of the `{`
    let depth = 0;
    let end = start;
    for (let i = start; i < source.length; i += 1) {
      const ch = source[i];
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    specs.push(source.slice(start, end + 1));
    opener.lastIndex = end + 1;
    match = opener.exec(source);
  }
  return specs;
}

/** Extract the `rateLimit: 'X'` value from a spec literal, or `null` if the field is absent. */
function rateLimitValue(spec: string): string | null {
  const found = /\brateLimit\s*:\s*['"]([A-Z0-9_]+)['"]/.exec(spec);
  return found === null ? null : (found[1] ?? null);
}

/** Scan one actions tree; return every coverage failure (empty when the tree is clean). */
export function scanActions(root: string): CoverageFailure[] {
  const failures: CoverageFailure[] = [];
  for (const file of listTypeScriptFiles(root)) {
    if (path.basename(file).startsWith('_')) continue; // kernel / request plumbing

    const source = fs.readFileSync(file, 'utf8');
    const specs = specObjectsIn(source);
    if (specs.length === 0) continue; // not a write definition (a transport, a helper, a schema)

    for (const spec of specs) {
      const value = rateLimitValue(spec);
      if (value === null) {
        failures.push({
          file,
          message: `a mutation() here has no required \`rateLimit\` descriptor — every public write must declare its §19.11.1 endpoint`,
        });
      } else if (!isWriteEndpoint(value)) {
        failures.push({
          file,
          message: `mutation() declares rateLimit: '${value}', which is not a WriteEndpoint in WRITE_LIMITS`,
        });
      }
    }

    if (!source.includes('enforce(')) {
      failures.push({
        file,
        message: `defines a write via mutation() but its body never reaches enforce(...) — the rate limit is declared but not applied`,
      });
    }
  }
  return failures;
}

function main(): void {
  const root = process.argv[2] ?? DEFAULT_ROOT;
  if (!fs.existsSync(root)) {
    process.stderr.write(`rate-limit-coverage: no such directory: ${root}\n`);
    process.exit(1);
  }

  const failures = scanActions(root);
  if (failures.length > 0) {
    process.stderr.write('rate-limit-coverage FAILED:\n');
    for (const failure of failures) {
      process.stderr.write(`  - ${failure.file}: ${failure.message}\n`);
    }
    process.exit(1);
  }
}

// Run only when invoked directly (via tsx / the ci:security script), never on import from a test.
const invokedPath = process.argv[1]?.replace(/\\/g, '/') ?? '';
if (invokedPath.endsWith('scripts/security/rate-limit-coverage.ts')) {
  main();
}
