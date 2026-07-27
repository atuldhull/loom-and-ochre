import { sql } from 'drizzle-orm';

import { db } from '../client';

/**
 * The maker-module read (phase 10a §2.2; PRD §7.15 / §12.2.2 FR-PDP-604). Sanity is phase
 * 12 and does not exist in this repo — building a client here would collide with it — so
 * the card is backed by `Setting` rows and one seeded portrait `Media` row.
 *
 * Phase 12 re-points getArtisanCard() at the Sanity ARTISAN doc (PRD §12.2). The call
 * sites do not change.
 *
 * The five keys ([ASSUMPTION] — not in FR-ADMIN-021's list, flagged in the 10a report):
 * `artisanName` · `studioTown` · `artisanYearsPractising` · `artisanOneLine` ·
 * `artisanPortraitMediaId` (the pointer exists because `media_owner_type` has no ARTISAN
 * value and adding one is a migration this phase must not write). ANY key missing,
 * soft-deleted or mistyped — or the portrait row missing — returns null and the module
 * does not render. No placeholder, no "Coming soon" (§2.2).
 */

export type ArtisanCard = {
  readonly name: string;
  readonly town: string;
  readonly yearsPractising: number;
  readonly oneLine: string;
  readonly portrait: {
    readonly cloudinaryPublicId: string;
    readonly altText: string;
    readonly width: number;
    readonly height: number;
  };
};

const ARTISAN_SETTING_KEYS = [
  'artisanName',
  'studioTown',
  'artisanYearsPractising',
  'artisanOneLine',
  'artisanPortraitMediaId',
];

type ArtisanRow = {
  settings: Record<string, unknown> | null;
  portrait: {
    cloudinaryPublicId: string;
    altText: string;
    width: number;
    height: number;
  } | null;
};

type Executor = Pick<typeof db, 'execute'>;

function asString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

export function createArtisanRepository(database: Executor = db) {
  return {
    async getArtisanCard(): Promise<ArtisanCard | null> {
      const keysArray = sql`ARRAY[${sql.join(
        ARTISAN_SETTING_KEYS.map((key) => sql`${key}`),
        sql`, `,
      )}]::text[]`;
      // ONE round trip: the five Setting rows plus the portrait Media row they point at.
      // DM-04: both reads filter `deletedAt IS NULL`.
      const result = await database.execute(sql`
        WITH s AS (
          SELECT jsonb_object_agg(st."key", st."valueJson") AS "settings"
          FROM "Setting" st
          WHERE st."scope" = 'GLOBAL' AND st."deletedAt" IS NULL
            AND st."key" = ANY(${keysArray})
        )
        SELECT
          s."settings" AS "settings",
          (
            SELECT jsonb_build_object(
              'cloudinaryPublicId', m."cloudinaryPublicId",
              'altText', m."altText",
              'width', m."width",
              'height', m."height"
            )
            FROM "Media" m
            WHERE m."deletedAt" IS NULL
              AND (s."settings" ->> 'artisanPortraitMediaId') ~
                    '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              AND m."id" = (s."settings" ->> 'artisanPortraitMediaId')::uuid
            LIMIT 1
          ) AS "portrait"
        FROM s
      `);

      const row = (result.rows as unknown as ArtisanRow[])[0];
      if (row === undefined) return null;
      const settings = row.settings ?? {};
      const name = asString(settings['artisanName']);
      const town = asString(settings['studioTown']);
      const oneLine = asString(settings['artisanOneLine']);
      const years = settings['artisanYearsPractising'];
      const yearsPractising =
        typeof years === 'number' && Number.isFinite(years) && years > 0 ? years : null;
      const portrait = row.portrait;
      if (
        name === null ||
        town === null ||
        oneLine === null ||
        yearsPractising === null ||
        portrait === null
      ) {
        return null; // any key missing ⇒ the module does not render (phase 10a §2.2)
      }
      return { name, town, yearsPractising, oneLine, portrait };
    },
  };
}

/** The default instance on the pooled client (the phase-9 repository convention). */
export const artisanRepository = createArtisanRepository();
