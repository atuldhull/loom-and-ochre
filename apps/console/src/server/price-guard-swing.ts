import 'server-only';

import { DomainError, newId } from '@repo/core';
import { sql } from 'drizzle-orm';

import { env } from '../env';

import { consoleDatabase } from './database';

/**
 * apps/console/src/server/price-guard-swing — the AUTHORITATIVE read of the price-guard swing
 * threshold (phase 33b §2.4; canon §7.26, NN-07).
 *
 * **The `Setting` row is the source of truth; the env var is only its default.** A tunable the
 * owner might change lives in `Setting` (NN-07) — phase 40's Settings page will let her edit it with
 * no deploy — so the guard reads the ROW, at request time, not `process.env`. `evaluatePriceChange`
 * (33a) reads NEITHER: it is pure and receives this number as an argument.
 *
 * Two failure postures, deliberately different:
 *  - **Row ABSENT** (a fresh database, or someone deleted it) → RESTORE it from the env default and
 *    return that. A missing tunable must never crash the shop; the guard heals itself and carries on.
 *  - **Row PRESENT but out of range** (not an integer, or outside 1..100) → THROW, loudly. A swing
 *    of `0` or `1000` is a guard that has been switched OFF, and that must never be silently treated
 *    as 50 — a guard you cannot see failing is not a guard.
 */

/** The `Setting` key, named once so the migration seed (0009) and this read cannot drift. */
const SWING_PERCENT_KEY = 'priceGuardSwingPercent';

/** A present-but-nonsensical swing row: refused loudly, never coerced to a default. */
export class PriceGuardMisconfiguredError extends DomainError {
  constructor(value: unknown) {
    super(
      'PRICE_GUARD_MISCONFIGURED',
      `Setting.${SWING_PERCENT_KEY} is ${JSON.stringify(value)}, which is not an integer 1..100. ` +
        'A swing threshold outside that range is a guard switched off; refusing rather than guessing.',
    );
  }
}

/** An integer strictly inside 1..100, or `null` — a percent of 0 disables the guard and is refused. */
function asSwingPercent(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value)) return null;
  return value >= 1 && value <= 100 ? value : null;
}

export async function readPriceGuardSwingPercent(): Promise<number> {
  const result = await consoleDatabase.db.execute(sql`
    SELECT "valueJson" AS "value"
    FROM "Setting"
    WHERE "scope" = 'GLOBAL' AND "key" = ${SWING_PERCENT_KEY} AND "deletedAt" IS NULL
    LIMIT 1
  `);
  const row = (result.rows as unknown as readonly { value: unknown }[])[0];

  if (row === undefined) {
    // Absent — self-heal from the env default (validated 1..100 at boot) and return it.
    await restoreDefaultRow();
    return env.PRICE_GUARD_SWING_PERCENT;
  }

  const percent = asSwingPercent(row.value);
  if (percent === null) throw new PriceGuardMisconfiguredError(row.value);
  return percent;
}

/**
 * Re-seed the GLOBAL row from the boot default. `ON CONFLICT DO NOTHING` on `uq_setting_key_scope`
 * makes two racing restores idempotent — the loser writes nothing rather than erroring. This is the
 * ONLY write in this module, and it happens only when the row is missing; the normal read path (the
 * row present) writes nothing at all, which is what keeps `previewPriceChange` a true read.
 */
async function restoreDefaultRow(): Promise<void> {
  await consoleDatabase.db.execute(sql`
    INSERT INTO "Setting" ("id", "key", "valueJson", "scope")
    VALUES (${newId()}, ${SWING_PERCENT_KEY}, ${JSON.stringify(env.PRICE_GUARD_SWING_PERCENT)}::jsonb, 'GLOBAL')
    ON CONFLICT ON CONSTRAINT "uq_setting_key_scope" DO NOTHING
  `);
}
