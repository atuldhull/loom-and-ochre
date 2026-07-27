import { formatHumanCode, HumanCodePrefixMissingError } from '@repo/core';
import type { HumanCodeKind } from '@repo/core';
import { and, eq, isNull, sql } from 'drizzle-orm';

import type { Tx } from '../human-codes';
import { setting } from '../schema/ops';

/**
 * Human codes for the seed — positional, never `nextval` (phase 06a §2.2). The runtime
 * producer in db/human-codes.ts burns a sequence value on every call, so it can never be
 * idempotent; the seed instead calls phase 05's PURE `formatHumanCode(prefix, kind, n)`
 * with an `n` derived from the fixture's position in its data module — the same fixture
 * gets the same code forever (NFR-OPS-006).
 */

/**
 * Read the code prefix from the `humanCodePrefix` Setting row, inside the seed's own
 * transaction. NEVER hard-code "LO" (D3: the brand is a placeholder). Missing, soft-deleted
 * or non-string row fails the whole seed — there is deliberately no fallback.
 */
export async function seedPrefix(tx: Tx): Promise<string> {
  const rows = await tx
    .select({ valueJson: setting.valueJson })
    .from(setting)
    .where(
      and(
        eq(setting.key, 'humanCodePrefix'),
        eq(setting.scope, 'GLOBAL'),
        isNull(setting.deletedAt), // DM-04: a soft-deleted Setting row does not exist
      ),
    );
  const prefix = rows[0]?.valueJson;
  if (typeof prefix !== 'string' || prefix.length === 0) {
    throw new HumanCodePrefixMissingError();
  }
  return prefix;
}

/** Thin wrapper over phase 05's pure formatter — the seed's only way to mint a code. */
export function seedHumanCode(prefix: string, kind: HumanCodeKind, n: number): string {
  return formatHumanCode(prefix, kind, n);
}

/**
 * Where each kind's codes live, and the EXACT sequence names from migration 0009 (do not
 * guess them): order_number_seq (START 10001), piece_code_seq, commission_ref_seq,
 * coa_number_seq, edition_code_seq (all START 1).
 *
 * `codePattern` builds the strict per-kind shape (e.g. `^LO-P-[0-9]+$`): only rows whose
 * code the seed (or the runtime producer) actually minted count towards the maximum —
 * a test fixture's arbitrary string in the same column never moves a sequence.
 */
const CODE_SOURCES: readonly {
  readonly kind: HumanCodeKind;
  readonly sequenceName: string;
  readonly tableName: string;
  readonly columnName: string;
  readonly infix: string | null;
}[] = [
  {
    kind: 'ORDER',
    sequenceName: 'order_number_seq',
    tableName: 'Order',
    columnName: 'orderNumber',
    infix: null,
  },
  {
    kind: 'PIECE',
    sequenceName: 'piece_code_seq',
    tableName: 'Piece',
    columnName: 'pieceCode',
    infix: 'P',
  },
  {
    kind: 'COMMISSION',
    sequenceName: 'commission_ref_seq',
    tableName: 'CommissionRequest',
    columnName: 'commissionRef',
    infix: 'C',
  },
  {
    kind: 'COA',
    sequenceName: 'coa_number_seq',
    tableName: 'COA',
    columnName: 'coaNumber',
    infix: 'COA',
  },
  {
    kind: 'EDITION',
    sequenceName: 'edition_code_seq',
    tableName: 'Edition',
    columnName: 'editionCode',
    infix: 'E',
  },
];

/** Escape every non-alphanumeric character so the prefix is matched literally in a regex. */
function escapeForRegex(value: string): string {
  return value.replace(/[^A-Za-z0-9]/g, (char) => `\\${char}`);
}

/**
 * THE single most dangerous line in phase 06 (§2.2): after the inserts, advance each
 * human-code sequence to the highest positional `n` any coded row in the database carries,
 * so the NEXT code the running application mints is the one after the seed's last. Skip
 * this and the first real Order tries to be its prefix + 10001 again and dies on
 * UNIQUE (orderNumber).
 *
 * Each maximum is derived from the rows ACTUALLY in the database at this moment — today the
 * catalogue is empty and this does nothing at all; in 06b/06d it lands each sequence one
 * past the seed's last code. `setval` sets an absolute value (idempotent by construction),
 * and is only called for kinds with at least one row (`setval(seq, 0)` under MINVALUE 1 is
 * an error). GREATEST guards against ever moving a sequence BACKWARDS past values the
 * runtime producer already burned.
 *
 * Called LAST inside the seed transaction, always.
 */
export async function advanceHumanCodeSequences(tx: Tx): Promise<void> {
  const prefix = escapeForRegex(await seedPrefix(tx));

  for (const source of CODE_SOURCES) {
    const pattern =
      source.infix === null ? `^${prefix}-[0-9]+$` : `^${prefix}-${source.infix}-[0-9]+$`;

    // Soft-deleted rows still count: their code was minted and may never be reused (DM-03).
    const maxResult = await tx.execute(sql`
      SELECT max(substring(${sql.raw(`"${source.columnName}"`)} from '([0-9]+)$')::bigint) AS "maxN"
      FROM ${sql.raw(`"${source.tableName}"`)}
      WHERE ${sql.raw(`"${source.columnName}"`)} ~ ${pattern}
    `);
    const rawMax = (maxResult.rows[0] as { maxN: string | number | bigint | null }).maxN;
    if (rawMax === null) continue; // no coded rows of this kind yet — leave the sequence alone

    const maxN = Number(rawMax);
    if (!Number.isSafeInteger(maxN) || maxN < 1) {
      throw new Error(`seed: refusing to advance ${source.sequenceName} to ${String(rawMax)}`);
    }

    await tx.execute(sql`
      SELECT setval(
        ${source.sequenceName}::regclass,
        GREATEST(${maxN}::bigint, (SELECT last_value FROM ${sql.raw(`"${source.sequenceName}"`)})),
        true
      )
    `);
  }
}
