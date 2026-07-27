import 'server-only';

import { sql } from 'drizzle-orm';

import { consoleDatabase } from './database';

/**
 * The leaf-Category picker's data for the three-question start (phase 35f §2.2).
 *
 * Exactly one LEAF Category per Product (canon §4.1, ADM-060.3). A Product is filed on a depth-2
 * leaf, never a depth-1 parent, so this read returns ONLY the leaves, grouped under their parent's
 * title for a readable `<optgroup>`. The parent is a heading, never a choosable option — choosing it
 * would file the piece on a non-leaf, which `trg_product_category_is_leaf` refuses at commit anyway.
 *
 * A read: plain SQL, `deletedAt IS NULL` on both the leaf and its parent (DM-04 — a leaf whose L1 is
 * soft-deleted has no place in the picker).
 */

export type CategoryGroup = {
  readonly parentTitle: string;
  readonly leaves: readonly { readonly id: string; readonly title: string }[];
};

type Row = { parentTitle: string; parentPosition: number; id: string; title: string; position: number };

export async function loadLeafCategories(): Promise<readonly CategoryGroup[]> {
  const result = await consoleDatabase.db.execute(sql`
    SELECT
      parent."title" AS "parentTitle",
      parent."position" AS "parentPosition",
      leaf."id" AS "id",
      leaf."title" AS "title",
      leaf."position" AS "position"
    FROM "Category" leaf
    JOIN "Category" parent ON parent."id" = leaf."parentId" AND parent."deletedAt" IS NULL
    WHERE leaf."depth" = 2 AND leaf."deletedAt" IS NULL
    ORDER BY parent."position" ASC, parent."title" ASC, leaf."position" ASC, leaf."title" ASC
  `);

  const groups = new Map<string, { parentTitle: string; leaves: { id: string; title: string }[] }>();
  for (const row of result.rows as unknown as readonly Row[]) {
    const key = `${String(row.parentPosition)}:${row.parentTitle}`;
    const existing = groups.get(key);
    if (existing === undefined) {
      groups.set(key, { parentTitle: row.parentTitle, leaves: [{ id: row.id, title: row.title }] });
    } else {
      existing.leaves.push({ id: row.id, title: row.title });
    }
  }
  return [...groups.values()];
}
