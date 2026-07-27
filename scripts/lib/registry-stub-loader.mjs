// A Node module-resolution hook (see `node:module` register) used ONLY by
// `scripts/check-runbook-coverage.ts` so it can import the Console's `defineAction` modules under
// plain `tsx` and read the live action registry (phase 34e §2.4).
//
// The Console action modules correctly carry `import 'server-only'` (and their `server/*`
// dependencies reach for `next/cache` / `next/headers`), all of which throw or misbehave outside
// a Next request scope. The real fence is the Next build — this hook only lets a build-time CI
// script load the module graph to enumerate the registry, exactly as `vitest.config.ts` aliases
// `server-only` to an empty stub for the `actions` / `admin-console` / `console-db` projects.
//
// It maps the fenced specifiers to an empty ES module and chains everything else to the next
// resolver (tsx's), so nothing about how the real code runs in production changes.

const EMPTY_MODULE = 'data:text/javascript,export{}';
const STUBBED = new Set(['server-only', 'client-only']);

export async function resolve(specifier, context, nextResolve) {
  if (STUBBED.has(specifier)) {
    return { url: EMPTY_MODULE, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
