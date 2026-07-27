/**
 * core/seo/redirects — the redirect PLAN, and nothing else (phase 15d §2.1).
 *
 * Pure, framework-free, no I/O, no ORM type, no clock. It answers ONE question: given every
 * `Redirect` row that already exists, what must the database look like after this new one is
 * written? The repository (`db/repositories/redirect.ts`) applies the answer inside a single
 * transaction; nothing else in the tree is allowed to write a `Redirect` row.
 *
 * RD-2 — CHAIN COLLAPSE — is the whole point. When `b -> c` is written, every existing
 * `a -> b` is rewritten to `a -> c` in the SAME transaction, so the table never contains a
 * chain and a crawler never spends two hops on one URL. SEO-18 makes a chain a build failure,
 * which means a chain in production is a defect and not a feature.
 *
 * RD-3 — a loop and a self-reference are refused BEFORE the write, by code, not by a comment.
 */

/** The one URL prefix a Product's PDP lives under (PRD §6.12). Not spelled anywhere else. */
export const PDP_PATH_PREFIX = '/products/';

/**
 * The site-relative path of a Product's PDP, from its slug — the ONE place `/products/{slug}` is
 * built (PRD §6.12). Phase 35d's `product.updateSlug` builds both the old and the new redirect
 * paths through this rather than hand-concatenating a string that a future rename could get subtly
 * wrong (a stray leading slash, a trailing one). Pure: no I/O, no validation of the slug's shape —
 * the caller's Zod schema owns that, and `isSafeRedirectPath` guards the write path downstream.
 */
export function pdpPath(slug: string): string {
  return `${PDP_PATH_PREFIX}${slug}`;
}

/**
 * The two columns the plan reasons about. `Redirect` also carries an id, a status code and a
 * reason (canon §8 entity 10) — none of which changes the shape of a chain, and none of which
 * belongs in a pure function. `fromPath` is unique, so it identifies the row.
 */
export type RedirectRow = {
  readonly fromPath: string;
  readonly toPath: string;
};

export type RedirectPlan =
  | {
      readonly kind: 'OK';
      /** The row to insert. */
      readonly insert: RedirectRow;
      /** Existing rows whose `toPath` must be re-pointed at the new terminus (RD-2). */
      readonly rewrite: readonly RedirectRow[];
    }
  | {
      readonly kind: 'REFUSED';
      readonly code: 'REDIRECT_LOOP' | 'REDIRECT_SELF';
    };

/**
 * How many stored hops the READ path will follow before it gives up (§2.3 item 4).
 *
 * The write path collapses chains, so the honest expected value is 1. This ceiling exists for
 * the row somebody forced in with raw SQL: three hops, then serve the terminus and report the
 * bug. It lives here so the writer's promise and the reader's tolerance are one number.
 */
export const MAX_REDIRECT_HOPS = 3;

/**
 * Is this a path we may put in a `Location` header?
 *
 * Site-relative, single leading slash. `//evil.example` is PROTOCOL-RELATIVE and resolves to
 * another origin — the classic open redirect — and so does anything carrying a scheme. The
 * write path refuses these at the Zod boundary; the read path checks again, because a row can
 * reach the table through a migration or a hand-run `INSERT` that never met the Zod schema.
 */
export function isSafeRedirectPath(path: string): boolean {
  if (!path.startsWith('/')) return false;
  if (path.startsWith('//')) return false;
  // A backslash is treated as a slash by several user agents, so `/\evil.example` is the same
  // open redirect wearing a different hat.
  if (path.startsWith('/\\')) return false;
  return !path.includes('\n') && !path.includes('\r');
}

/**
 * Plan the write. `existing` is every LIVE `Redirect` row (the caller has already filtered
 * `deletedAt IS NULL` — DM-04; a soft-deleted row is not a redirect and must not collapse
 * into anything).
 */
export function planRedirect(
  existing: readonly RedirectRow[],
  next: { readonly fromPath: string; readonly toPath: string },
): RedirectPlan {
  // RD-3, the cheap half: a path that redirects to itself is an infinite loop of one.
  if (next.fromPath === next.toPath) return { kind: 'REFUSED', code: 'REDIRECT_SELF' };

  // RD-3, the general half: walk forward from the proposed TARGET through the rows that already
  // exist. If the walk ever arrives back at the proposed SOURCE, this write would close a cycle.
  // The walk is bounded by the number of rows, so a cycle that is ALREADY in the table (forced
  // in by raw SQL) can never spin here either.
  const byFromPath = new Map<string, string>();
  for (const row of existing) byFromPath.set(row.fromPath, row.toPath);

  let cursor: string | undefined = byFromPath.get(next.toPath);
  let steps = 0;
  while (cursor !== undefined && steps <= existing.length) {
    if (cursor === next.fromPath) return { kind: 'REFUSED', code: 'REDIRECT_LOOP' };
    cursor = byFromPath.get(cursor);
    steps += 1;
  }

  // RD-2: every branch that pointed at the old address now points at the new one. Multi-branch
  // counts — `a -> b` and `x -> b`, then `b -> c`, leaves `a -> c`, `x -> c` and `b -> c`.
  const rewrite = existing
    .filter((row) => row.toPath === next.fromPath)
    .map((row) => ({ fromPath: row.fromPath, toPath: next.toPath }));

  return {
    kind: 'OK',
    insert: { fromPath: next.fromPath, toPath: next.toPath },
    rewrite,
  };
}
