import type { Tx } from '@repo/core/actions';
import { pdpPath } from '@repo/core';
import { sql } from 'drizzle-orm';

/**
 * db/repositories/product-slug — the reads and the one optimistic write behind 35d's guarded
 * `product.updateSlug` (phase 35d §2.1). Raw, readable SQL; takes the caller's transaction first
 * and opens none of its own (canon §6 rule 8), exactly like `product-status.ts` and
 * `publish-gate.ts`.
 *
 * **This file does NOT write the `Redirect` row.** That is phase 15d's `createRedirect`, the one
 * and only redirect write path — the action calls it on the same transaction. Here we only move
 * `Product.slug` and answer the "is this address free?" question the action asks BEFORE it does.
 */

export type ProductSlugFacts = {
  readonly slug: string;
  readonly status: string;
  readonly availabilityType: string;
  readonly version: number;
};

type RawFacts = {
  slug: string;
  status: string;
  availabilityType: string;
  version: number | string;
};

function toInt(value: number | string): number {
  return typeof value === 'string' ? Number.parseInt(value, 10) : value;
}

/**
 * Read the facts `product.updateSlug` needs: the current slug (the `fromPath`), the status (so a
 * DRAFT is steered back to `product.update`), the availability type (RD-5's sold-Piece check reads
 * it too, but from `createRedirect`) and the version (the optimistic guard). `null` when the
 * Product does not exist or is soft-deleted (DM-04: a soft-deleted row is not a row).
 */
export async function readProductForSlugChange(
  tx: Tx,
  id: string,
): Promise<ProductSlugFacts | null> {
  const result = await tx.execute(sql`
    SELECT "slug", "status", "availabilityType", "version"
    FROM "Product"
    WHERE "id" = ${id} AND "deletedAt" IS NULL
    LIMIT 1
  `);
  const row = (result.rows as unknown as readonly RawFacts[])[0];
  if (row === undefined) return null;
  return {
    slug: row.slug,
    status: row.status,
    availabilityType: row.availabilityType,
    version: toInt(row.version),
  };
}

/**
 * Is `slug` already spoken for? Yes when a DIFFERENT live Product already carries it (slug is a
 * unique citext, so the comparison is case-insensitive), OR when a live `Redirect` already answers
 * `/products/{slug}` — moving a Product there would put a PDP behind a 301 that shadows it. This is
 * a Product-slug rule, not a Redirect rule, so the action checks it BEFORE it calls `createRedirect`
 * (35d §2.1 item 5).
 */
export async function isSlugTaken(
  tx: Tx,
  input: { readonly slug: string; readonly excludeProductId: string },
): Promise<boolean> {
  const productHit = await tx.execute(sql`
    SELECT 1
    FROM "Product"
    WHERE "slug" = ${input.slug} AND "deletedAt" IS NULL AND "id" <> ${input.excludeProductId}
    LIMIT 1
  `);
  if (productHit.rows.length > 0) return true;

  const redirectHit = await tx.execute(sql`
    SELECT 1
    FROM "Redirect"
    WHERE "fromPath" = ${pdpPath(input.slug)} AND "deletedAt" IS NULL
    LIMIT 1
  `);
  return redirectHit.rows.length > 0;
}

/**
 * A real, free alternative to suggest when the slug is taken (35d §2.1 item 5 — "suggest a real,
 * free alternative", never a dead one). Appends `-no-{n}` and returns the first that is actually
 * free, so the copy can say *"Try `indigo-fields-no-9`."* and mean it. Bounded so a pathological
 * catalogue can never spin here; falls back to a uuid-suffixed address, which is always free.
 */
export async function suggestFreeSlug(
  tx: Tx,
  input: { readonly baseSlug: string; readonly excludeProductId: string },
): Promise<string> {
  for (let n = 2; n <= 50; n += 1) {
    const candidate = `${input.baseSlug}-no-${n}`;
    if (!(await isSlugTaken(tx, { slug: candidate, excludeProductId: input.excludeProductId }))) {
      return candidate;
    }
  }
  return `${input.baseSlug}-${Date.now().toString(36)}`;
}

/**
 * Move `Product.slug` under its version. Optimistic (SM-12, FR-ADMIN-035): zero rows means the row
 * moved under the caller and the action turns that into `STALE_VERSION` — never a silent overwrite.
 * Bumps `version` and stamps `updatedAt`. Returns the updated row, or `null` on a version miss.
 */
export async function updateProductSlug(
  tx: Tx,
  input: { readonly id: string; readonly expectedVersion: number; readonly slug: string },
): Promise<{ readonly id: string; readonly slug: string; readonly version: number } | null> {
  const result = await tx.execute(sql`
    UPDATE "Product" SET
      "slug" = ${input.slug},
      "updatedAt" = now(),
      "version" = "version" + 1
    WHERE "id" = ${input.id}
      AND "version" = ${input.expectedVersion}
      AND "deletedAt" IS NULL
    RETURNING "id", "slug", "version"
  `);
  const row = (result.rows as unknown as readonly { id: string; slug: string; version: number | string }[])[0];
  return row === undefined ? null : { id: row.id, slug: row.slug, version: toInt(row.version) };
}
