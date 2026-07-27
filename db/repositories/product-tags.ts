import type { Tx } from '@repo/core/actions';
import { sql } from 'drizzle-orm';

/**
 * db/repositories/product-tags — THE ONE tag-assignment write path (phase 35g.1 §A).
 *
 * `product.update` calls `syncProductTags` inside its own transaction to bring a Product's HAND-SET
 * (owner-chosen) Tag set to exactly the closed-vocabulary keys the owner picked: inserts the added,
 * deletes the removed. There is no other place that writes a `ProductTag` row for the owner path —
 * the seed's `seedProductTags` is the only other writer and it is fixtures, not a live action.
 *
 * **The closed vocabulary is the `Tag` table itself (canon §4.2, AMENDMENT-02 §3).** Every requested
 * `type:slug` key must resolve to a live, NON-derived `Tag` row; an unknown slug, an unknown type,
 * or a DERIVED type (`price-band` / `availability-type`, which are computed from the price and the
 * availability type and are never hand-set) is refused by name — there is no free-text tag creation.
 *
 * **Derived `ProductTag` rows are never touched here.** The sync is scoped to the hand-set half of
 * the join table (`Tag.isDerived = false`), so the two automatic tags a Product carries survive an
 * owner's edit of its colours or materials. `ProductTag` is a join table with `createdAt` only (no
 * soft delete, PRD §20.4.3), so a removed tag is a hard `DELETE` of the join row — the `Tag` row
 * itself is vocabulary and is never deleted.
 *
 * Raw, readable SQL; takes the caller's transaction first and opens none of its own (canon §6 rule
 * 8), exactly like every repository here.
 */

/** One assigned Tag, as the owner picks it: `type:value` from the closed vocabulary. */
export type TagKey = { readonly type: string; readonly slug: string };

/** `syncProductTags` outcome: applied, or the first key that is not an assignable vocabulary tag. */
export type SyncProductTagsResult =
  | { readonly ok: true; readonly assigned: readonly TagKey[] }
  | { readonly ok: false; readonly unknownKey: string };

/**
 * Read the HAND-SET (non-derived) Tags currently assigned to a Product, as `{type, slug}`. The two
 * derived tags are excluded — this is the set the owner controls and the set the ledger/undo track.
 * Deterministically ordered so a snapshot is stable.
 */
export async function readAssignedHandSetTags(tx: Tx, productId: string): Promise<TagKey[]> {
  const result = await tx.execute(sql`
    SELECT t."type" AS "type", t."slug" AS "slug"
    FROM "ProductTag" pt
    JOIN "Tag" t ON t."id" = pt."tagId"
    WHERE pt."productId" = ${productId} AND t."isDerived" = false AND t."deletedAt" IS NULL
    ORDER BY t."type" ASC, t."slug" ASC
  `);
  return (result.rows as unknown as readonly { type: string; slug: string }[]).map((r) => ({
    type: r.type,
    slug: r.slug,
  }));
}

const keyOf = (k: TagKey): string => `${k.type}:${k.slug}`;

/**
 * Bring a Product's hand-set Tag set to exactly `keys`. Validates EVERY key against the live,
 * non-derived vocabulary first — one unknown key refuses the whole sync (nothing is written) so a
 * partial, half-tagged Product can never result from a typo. Then, for the resolved ids: DELETE the
 * hand-set join rows no longer wanted, INSERT the newly wanted ones. Derived join rows are untouched.
 * Idempotent: re-assigning the same set writes nothing.
 */
export async function syncProductTags(
  tx: Tx,
  productId: string,
  keys: readonly TagKey[],
): Promise<SyncProductTagsResult> {
  // Dedupe the request by `type:slug` (a repeated colour family is one assignment).
  const requested = new Map<string, TagKey>();
  for (const key of keys) requested.set(keyOf(key), key);

  // The closed, hand-set vocabulary, straight from the Tag table (never a hard-coded list).
  const vocabResult = await tx.execute(sql`
    SELECT "id", "type", "slug" FROM "Tag" WHERE "isDerived" = false AND "deletedAt" IS NULL
  `);
  const vocab = new Map<string, string>(); // `type:slug` -> tagId
  for (const row of vocabResult.rows as unknown as readonly { id: string; type: string; slug: string }[]) {
    vocab.set(`${row.type}:${row.slug}`, row.id);
  }

  // Resolve every requested key. An unknown / derived / unknown-type key refuses the whole sync.
  const targetIds: string[] = [];
  for (const [key] of requested) {
    const id = vocab.get(key);
    if (id === undefined) return { ok: false, unknownKey: key };
    targetIds.push(id);
  }
  const targetIdSet = new Set(targetIds);

  // The hand-set join rows this Product carries right now (ids only; derived rows excluded).
  const currentResult = await tx.execute(sql`
    SELECT pt."tagId" AS "tagId"
    FROM "ProductTag" pt
    JOIN "Tag" t ON t."id" = pt."tagId"
    WHERE pt."productId" = ${productId} AND t."isDerived" = false AND t."deletedAt" IS NULL
  `);
  const currentIds = (currentResult.rows as unknown as readonly { tagId: string }[]).map((r) => r.tagId);
  const currentIdSet = new Set(currentIds);

  const toDelete = currentIds.filter((id) => !targetIdSet.has(id));
  const toInsert = targetIds.filter((id) => !currentIdSet.has(id));

  if (toDelete.length > 0) {
    const inList = sql.join(
      toDelete.map((id) => sql`${id}`),
      sql`, `,
    );
    await tx.execute(sql`
      DELETE FROM "ProductTag" WHERE "productId" = ${productId} AND "tagId" IN (${inList})
    `);
  }

  if (toInsert.length > 0) {
    const values = sql.join(
      toInsert.map((id) => sql`(${productId}, ${id})`),
      sql`, `,
    );
    await tx.execute(sql`
      INSERT INTO "ProductTag" ("productId", "tagId") VALUES ${values}
      ON CONFLICT ("productId", "tagId") DO NOTHING
    `);
  }

  return { ok: true, assigned: [...requested.values()] };
}
