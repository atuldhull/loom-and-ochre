import type { Tx } from '@repo/core/actions';
import { newId } from '@repo/core';
import { sql } from 'drizzle-orm';

/**
 * db/repositories/studio-profile — the WRITE side of the nine identity `Setting` rows (phase 34f).
 *
 * Separate from `settings.ts` (which the STOREFRONT imports for its reads) so the write path — and
 * its `@repo/core/actions` `Tx` import — never rides into the public bundle. Reads for the write
 * are `FOR UPDATE`, inside the kernel's transaction, so the version check and the value writes see
 * one snapshot and a concurrent edit serialises behind them (SM-12, DM-02).
 *
 * Raw, readable SQL, quoted PascalCase/camelCase (`"Setting"."valueJson"`). Takes the caller's
 * transaction first and opens none of its own — the entity change and its `AuditLog` row are
 * written in one transaction or neither is (canon §6 rule 8). Returns domain values, never ORM rows.
 */

/** One row read `FOR UPDATE`: its raw stored value and its optimistic-concurrency version. */
export type ProfileRowForUpdate = { readonly value: unknown; readonly version: number };

/** The portrait's display facts — its Cloudinary id and human-written alt (35b). */
export type PortraitMedia = { readonly cloudinaryPublicId: string; readonly altText: string };

/**
 * Read one `Media` row by id for the profile portrait preview — ANY `ownerType` (the seeded
 * portrait is `JOURNAL`, phase 10a), `deletedAt IS NULL`. `null` when the pointer resolves to no
 * live row. Read-only; safe on the pooled client.
 */
export async function readPortraitMedia(
  executor: Tx,
  mediaId: string,
): Promise<PortraitMedia | null> {
  const result = await executor.execute(sql`
    SELECT "cloudinaryPublicId", "altText"
    FROM "Media"
    WHERE "id" = ${mediaId} AND "deletedAt" IS NULL
    LIMIT 1
  `);
  const row = (result.rows as unknown as readonly { cloudinaryPublicId: string; altText: string }[])[0];
  return row === undefined ? null : { cloudinaryPublicId: row.cloudinaryPublicId, altText: row.altText };
}

/**
 * Read the nine identity rows `FOR UPDATE`, keyed by `key`. A key with no live row is simply absent
 * from the map (its `version` counts as 0 in the aggregate). `deletedAt IS NULL` — a soft-deleted
 * row reads as absent, exactly as the storefront readers see it (DM-04).
 */
export async function readStudioProfileForUpdate(
  tx: Tx,
  keys: readonly string[],
): Promise<Map<string, ProfileRowForUpdate>> {
  const result = await tx.execute(sql`
    SELECT s."key" AS "key", s."valueJson" AS "value", s."version" AS "version"
    FROM "Setting" s
    WHERE s."scope" = 'GLOBAL'
      AND s."key" IN (${sql.join(
        keys.map((key) => sql`${key}`),
        sql`, `,
      )})
      AND s."deletedAt" IS NULL
    FOR UPDATE
  `);
  const rows = result.rows as { key: string; value: unknown; version: number | string }[];
  return new Map(
    rows.map((row) => [
      row.key,
      {
        value: row.value,
        version: typeof row.version === 'string' ? Number.parseInt(row.version, 10) : row.version,
      },
    ]),
  );
}

/**
 * UPSERT one identity `Setting` row and bump its `version` by one. A new key is INSERTed at version
 * 1; an existing (or soft-deleted) row of the same `(key, scope)` is UPDATEd and REVIVED
 * (`deletedAt = NULL`) so clearing then re-setting a value never leaves a dead row behind. The
 * value is bound as JSON text cast to `jsonb`; a JSON `null` is a real cleared VALUE (the readers
 * treat it as absent), never an SQL `NULL` (the column is `NOT NULL`).
 *
 * Returns the new `version`. There is no optimistic `WHERE version = $expected` here: the whole
 * profile's concurrency is checked ONCE against the aggregate version by the action, before any of
 * these writes, so a stale save is refused before it can touch a single row.
 */
export async function upsertStudioProfileValue(
  tx: Tx,
  input: {
    readonly key: string;
    readonly valueJson: unknown;
    readonly updatedBy: string;
  },
): Promise<number> {
  const json = JSON.stringify(input.valueJson ?? null);
  const result = await tx.execute(sql`
    INSERT INTO "Setting" ("id", "key", "valueJson", "scope", "updatedBy", "version")
    VALUES (${newId()}, ${input.key}, ${json}::jsonb, 'GLOBAL', ${input.updatedBy}, 1)
    ON CONFLICT ("key", "scope") DO UPDATE SET
      "valueJson" = excluded."valueJson",
      "updatedBy" = excluded."updatedBy",
      "deletedAt" = NULL,
      "deletedBy" = NULL,
      "deleteReason" = NULL,
      "updatedAt" = now(),
      "version" = "Setting"."version" + 1
    RETURNING "version"
  `);
  const row = (result.rows as unknown as readonly { version: number | string }[])[0];
  if (row === undefined) {
    throw new Error(`SETTING_WRITE_FAILED: could not write "${input.key}".`);
  }
  return typeof row.version === 'string' ? Number.parseInt(row.version, 10) : row.version;
}
