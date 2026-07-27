/**
 * A test double for `next/cache`, aliased in by the `api` Vitest project (vitest.config.ts).
 *
 * The real `revalidateTag` only runs inside Next's request scope; in bare Vitest it warns and
 * throws, so the webhook route's revalidation is exercised against this deterministic stub.
 * The route and the test both resolve `next/cache`/this file to the same module instance, so
 * `revalidateTagCalls` is shared — the test reads it to assert the exact tag set.
 *
 * No `import { vi }` here: pulling the Vitest runtime into a graph module (rather than a spec)
 * trips "Vitest failed to find the runner". The one-shot throw is a plain mutable flag instead.
 */

export const revalidateTagCalls: string[] = [];
let throwOnNext: Error | null = null;

/**
 * The route calls `revalidateTag(tag, 'max')`; the extra argument is simply ignored at runtime.
 * tsc type-checks the route against the REAL next/cache types (this alias is Vitest-only), so
 * the stub declares just the `tag` it records.
 */
export function revalidateTag(tag: string): undefined {
  revalidateTagCalls.push(tag);
  if (throwOnNext !== null) {
    const error = throwOnNext;
    throwOnNext = null;
    throw error;
  }
  return undefined;
}

/**
 * Phase 15c: `lib/sitemap/documents.ts` (which owns the one `sitemap` cache tag) also imports
 * `unstable_cache`, so the stub has to provide it or the module cannot be linked in a spec.
 * A PASSTHROUGH, not a cache: these specs are about which tags are revalidated and which URLs
 * are submitted, and a real cache in the middle would only be able to hide those answers.
 */
export function unstable_cache<TArgs extends unknown[], TResult>(
  callback: (...args: TArgs) => Promise<TResult>,
): (...args: TArgs) => Promise<TResult> {
  return callback;
}

/** Arm a one-shot throw on the next `revalidateTag` call — the failure-injection seam (§5 AC 6). */
export function __throwOnNextRevalidate(error: Error): void {
  throwOnNext = error;
}

/** Clear recorded calls and any armed throw — called in the spec's beforeEach. */
export function __resetRevalidateStub(): void {
  revalidateTagCalls.length = 0;
  throwOnNext = null;
}
