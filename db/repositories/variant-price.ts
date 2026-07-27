import type { Tx } from '@repo/core/actions';
import { newId } from '@repo/core';
import { sql } from 'drizzle-orm';

/**
 * db/repositories/variant-price — the live price of one `(variant, currency)` (phase 33b §2.5).
 *
 * The price IS the row (DM-12): one `VariantPrice` per currency, its `priceMinor` in minor units,
 * its per-currency `costFloorMinor`, and the `version` phase 33c's optimistic write is checked
 * against. `previewPriceChange` reads this to run the guard and to bind the intent token to what the
 * server actually holds — never to a price the client sent.
 *
 * Raw, readable SQL, quoted PascalCase/camelCase — `"VariantPrice"."priceMinor"`. Takes the
 * caller's transaction (or the pooled client) first and opens none of its own, like every
 * repository here. Read-only; the WRITE arrives with 33c.
 */

export type VariantPriceRow = {
  /** Minor units, `bigint` — never through `Number()` (DM-01). */
  readonly priceMinor: bigint;
  /** The per-currency cost floor, or `null` when none is set for this currency. */
  readonly costFloorMinor: bigint | null;
  /** `SM-12` optimistic-concurrency version — the `expectedVersion` the client echoes back (33c). */
  readonly version: number;
};

/** The row shape the driver returns, and the mapper to a domain `VariantPriceRow`. */
type PriceRow = {
  priceMinor: bigint | string;
  costFloorMinor: bigint | string | null;
  version: number | string;
};

function toVariantPriceRow(row: PriceRow): VariantPriceRow {
  return {
    priceMinor: BigInt(row.priceMinor),
    costFloorMinor: row.costFloorMinor === null ? null : BigInt(row.costFloorMinor),
    version: typeof row.version === 'string' ? Number.parseInt(row.version, 10) : row.version,
  };
}

/**
 * Read the live price row, or `null` when the currency is unpriced or the row is soft-deleted
 * (DM-04 — a soft-deleted row is not a row). `currency` is a `char(3)` (`INR`/`USD`/`GBP`/`EUR`),
 * so a plain text comparison is exact; there is no enum cast to get wrong.
 */
export async function readVariantPrice(
  tx: Tx,
  variantId: string,
  currency: string,
): Promise<VariantPriceRow | null> {
  const result = await tx.execute(sql`
    SELECT "priceMinor", "costFloorMinor", "version"
    FROM "VariantPrice"
    WHERE "variantId" = ${variantId} AND "currency" = ${currency} AND "deletedAt" IS NULL
    LIMIT 1
  `);
  const row = (result.rows as unknown as readonly PriceRow[])[0];
  return row === undefined ? null : toVariantPriceRow(row);
}

/**
 * The same read, but `FOR UPDATE` — phase 33c's `product.updatePrice` takes the row lock so that
 * the verdict it recomputes and the version it writes see ONE consistent snapshot, and a concurrent
 * price change serialises behind it rather than racing it (§14.6, DM-02). Must be called inside the
 * kernel's transaction.
 */
export async function readVariantPriceForUpdate(
  tx: Tx,
  variantId: string,
  currency: string,
): Promise<VariantPriceRow | null> {
  const result = await tx.execute(sql`
    SELECT "priceMinor", "costFloorMinor", "version"
    FROM "VariantPrice"
    WHERE "variantId" = ${variantId} AND "currency" = ${currency} AND "deletedAt" IS NULL
    LIMIT 1
    FOR UPDATE
  `);
  const row = (result.rows as unknown as readonly PriceRow[])[0];
  return row === undefined ? null : toVariantPriceRow(row);
}

/**
 * Phase 35g.1 §C — INSERT the FIRST price for a `(variant, currency)` that has none. The SAME
 * guarded `product.updatePrice` action calls this (never a second write path): `product.create`
 * seeds NO price (35a's DRAFT-exempt trigger), so the first rupee price a piece ever gets is created
 * here, through the full guard (passkey step-up + reason + owner alert + the one `AuditLog` row).
 * There is no prior price, so there is nothing to swing against and no re-confirmation to demand —
 * the caller handles the null-prior verdict; this only writes the row.
 *
 * `id` is a UUID v7 minted in TypeScript (DM-03 — `gen_random_uuid()` would be a v4). `version`
 * starts at 1. `priceMinor` is bound as a decimal string cast to `bigint`, exact above 2^53 (DM-01);
 * the caller has already refused `<= 0`, and the DB `CHECK ("priceMinor" > 0)` is the second, DB
 * enforcement.
 *
 * The `(variantId, currency)` UNIQUE is FULL (no `deletedAt` predicate), so a soft-deleted row of
 * the same currency would block a bare INSERT. `ON CONFLICT ... DO UPDATE ... WHERE deletedAt IS NOT
 * NULL` REVIVES exactly that soft-deleted row and no other: if a LIVE row already exists (a
 * concurrent first-price write that committed first) the `WHERE` matches nothing, zero rows return,
 * and the caller raises `STALE_VERSION` rather than creating a second price or clobbering the first.
 */
export async function insertVariantPrice(
  tx: Tx,
  input: {
    readonly variantId: string;
    readonly currency: string;
    readonly newPriceMinor: bigint;
  },
): Promise<VariantPriceRow | null> {
  const result = await tx.execute(sql`
    INSERT INTO "VariantPrice" ("id", "variantId", "currency", "priceMinor", "version")
    VALUES (${newId()}, ${input.variantId}, ${input.currency}, ${input.newPriceMinor.toString()}::bigint, 1)
    ON CONFLICT ("variantId", "currency") DO UPDATE SET
      "priceMinor" = excluded."priceMinor",
      "deletedAt" = NULL,
      "deletedBy" = NULL,
      "deleteReason" = NULL,
      "updatedAt" = now(),
      "version" = "VariantPrice"."version" + 1
    WHERE "VariantPrice"."deletedAt" IS NOT NULL
    RETURNING "priceMinor", "costFloorMinor", "version"
  `);
  const row = (result.rows as unknown as readonly PriceRow[])[0];
  return row === undefined ? null : toVariantPriceRow(row);
}

/**
 * Phase 33e — a human LABEL for the variant's product, so a price-change alert reads *"Indigo
 * Fields No. 7"* and not a uuid. Joins `"ProductVariant"` to its `"Product"` and returns the
 * product `title` (the variant's own `title` where it differs, so a multi-size piece is
 * distinguishable). `null` when the variant no longer resolves — the composer then falls back to a
 * generic label rather than crash. Read-only, transaction-first, like the rest of this file.
 */
export async function readVariantProductLabel(tx: Tx, variantId: string): Promise<string | null> {
  const result = await tx.execute(sql`
    SELECT "p"."title" AS "productTitle", "v"."title" AS "variantTitle"
    FROM "ProductVariant" "v"
    JOIN "Product" "p" ON "p"."id" = "v"."productId"
    WHERE "v"."id" = ${variantId} AND "v"."deletedAt" IS NULL
    LIMIT 1
  `);
  const row = (result.rows as unknown as readonly { productTitle: string; variantTitle: string }[])[0];
  if (row === undefined) return null;
  return row.variantTitle && row.variantTitle !== row.productTitle
    ? `${row.productTitle} — ${row.variantTitle}`
    : row.productTitle;
}

/**
 * `FR-ADMIN-035` / §24.4.7 (*"Never last-write-wins on a price, under any circumstances."*) — the
 * optimistic price write. `WHERE "version" = $expected` and `"version" = "version" + 1` in ONE
 * statement: **zero rows returned means REFUSE** (the caller raises `STALE_VERSION`), never "write
 * it anyway". `priceMinor` is bound as a decimal string cast to `bigint`, so a value above 2^53 is
 * written exactly (DM-01). Returns the updated row, or `null` on a version miss.
 */
export async function updateVariantPrice(
  tx: Tx,
  input: {
    readonly variantId: string;
    readonly currency: string;
    readonly expectedVersion: number;
    readonly newPriceMinor: bigint;
  },
): Promise<VariantPriceRow | null> {
  const result = await tx.execute(sql`
    UPDATE "VariantPrice" SET
      "priceMinor" = ${input.newPriceMinor.toString()}::bigint,
      "updatedAt" = now(),
      "version" = "version" + 1
    WHERE "variantId" = ${input.variantId}
      AND "currency" = ${input.currency}
      AND "version" = ${input.expectedVersion}
      AND "deletedAt" IS NULL
    RETURNING "priceMinor", "costFloorMinor", "version"
  `);
  const row = (result.rows as unknown as readonly PriceRow[])[0];
  return row === undefined ? null : toVariantPriceRow(row);
}
