import type { Tx } from '@repo/core/actions';
import { sql } from 'drizzle-orm';

/**
 * db/repositories/product-write — the two `"Product"` statements `product.update` needs
 * (phase 32c §2.2, §2.4).
 *
 * **`db/repositories/`, not `db/repos/`** — settled in 32b: `db/repositories/` is what is on disk
 * and has been since phase 5, and `db/repos/` does not exist. One tree.
 *
 * Raw, readable SQL. Every identifier is double-quoted PascalCase / camelCase — the table is
 * `"Product"`, the column is `"materialsDeclaration"`; there is no snake_case table in this
 * database.
 *
 * **Every function takes the caller's transaction first and none of them opens its own.** The
 * entity change and its `AuditLog` row are written in one transaction or neither is (canon §6
 * rule 8). The parameter is `core/actions`' hand-written `Tx` PORT rather than a Drizzle type, so
 * a handler declared in framework-free `core/` can hand its transaction straight through.
 *
 * **TEXT ONLY.** Not price (phase 33 and `VariantPrice` — DM-12), not status, not stock, not
 * availability. `product.update` is the text-edit action; a price that could be changed through it
 * would be a price change with no swing guard, no typed re-entry and no step-up.
 */

/**
 * The five editable text fields of a Product, plus the concurrency column.
 *
 * **There is no `care` column and this is not an omission.** Phase 32c's prose lists "title,
 * description, story, materials, care"; canon §8.2 #1 and the phase 4a schema give
 * `descriptionHtml`, `storyHtml` and `materialsDeclaration` and no care field, so care is not
 * written here. Inventing a column would be a schema change without a migration.
 */
export type ProductText = {
  readonly id: string;
  readonly version: number;
  readonly title: string;
  readonly subtitle: string | null;
  readonly descriptionHtml: string | null;
  readonly storyHtml: string | null;
  readonly materialsDeclaration: string;
};

/** The fields a caller may change. An absent key means "leave it alone". */
export type ProductTextPatch = {
  readonly title?: string | undefined;
  readonly subtitle?: string | null | undefined;
  readonly descriptionHtml?: string | null | undefined;
  readonly storyHtml?: string | null | undefined;
  readonly materialsDeclaration?: string | undefined;
};

type ProductRow = {
  id: string;
  version: number | string;
  title: string;
  subtitle: string | null;
  descriptionHtml: string | null;
  storyHtml: string | null;
  materialsDeclaration: string;
};

function toProductText(row: ProductRow): ProductText {
  return {
    id: row.id,
    // `int` arrives as a number through this driver, but a bound `numeric`-ish read is spelled
    // out rather than trusted: a version that silently became a string would compare `false`
    // against every `expectedVersion` and turn every save into a phantom conflict.
    version: typeof row.version === 'string' ? Number.parseInt(row.version, 10) : row.version,
    title: row.title,
    subtitle: row.subtitle,
    descriptionHtml: row.descriptionHtml,
    storyHtml: row.storyHtml,
    materialsDeclaration: row.materialsDeclaration,
  };
}

const TEXT_COLUMNS = sql`"id", "version", "title", "subtitle", "descriptionHtml", "storyHtml", "materialsDeclaration"`;

/**
 * Read the text of one Product. `null` when it does not exist **or is soft-deleted** (DM-04: a
 * soft-deleted row is not a row — "deleted means invisible" is a property of every read of this
 * table, not a filter each caller remembers).
 */
export async function findProductText(tx: Tx, id: string): Promise<ProductText | null> {
  const result = await tx.execute(sql`
    SELECT ${TEXT_COLUMNS} FROM "Product" WHERE "id" = ${id} AND "deletedAt" IS NULL LIMIT 1
  `);

  const rows = result.rows as unknown as readonly ProductRow[];
  const found = rows[0];
  return found === undefined ? null : toProductText(found);
}

/**
 * `FR-ADMIN-035` / SM-12 — the optimistic write. **Zero rows returned means REFUSE**, and the
 * caller turns that into `STALE_VERSION`; it never means "write it anyway".
 *
 * `"version" = "version" + 1` and `WHERE "version" = $expected` in ONE statement is the whole
 * mechanism: two writers who both read version 3 issue the same statement, Postgres serialises
 * them, and the second one matches nothing. There is no read-then-write window to lose.
 *
 * `COALESCE` is deliberate over a dynamically-built SET list: an absent key leaves the column
 * alone, the statement is the same every time, and there is no string concatenation anywhere near
 * a write path (canon §10 — boring over clever).
 */
export async function updateProductText(
  tx: Tx,
  input: {
    readonly id: string;
    readonly expectedVersion: number;
    readonly patch: ProductTextPatch;
  },
): Promise<ProductText | null> {
  const { patch } = input;

  const result = await tx.execute(sql`
    UPDATE "Product" SET
      "title" = COALESCE(${patch.title ?? null}, "title"),
      "subtitle" = CASE WHEN ${patch.subtitle === undefined} THEN "subtitle" ELSE ${patch.subtitle ?? null} END,
      "descriptionHtml" = CASE WHEN ${patch.descriptionHtml === undefined} THEN "descriptionHtml" ELSE ${patch.descriptionHtml ?? null} END,
      "storyHtml" = CASE WHEN ${patch.storyHtml === undefined} THEN "storyHtml" ELSE ${patch.storyHtml ?? null} END,
      "materialsDeclaration" = COALESCE(${patch.materialsDeclaration ?? null}, "materialsDeclaration"),
      "updatedAt" = now(),
      "version" = "version" + 1
    WHERE "id" = ${input.id}
      AND "version" = ${input.expectedVersion}
      AND "deletedAt" IS NULL
    RETURNING ${TEXT_COLUMNS}
  `);

  const rows = result.rows as unknown as readonly ProductRow[];
  const updated = rows[0];
  return updated === undefined ? null : toProductText(updated);
}
