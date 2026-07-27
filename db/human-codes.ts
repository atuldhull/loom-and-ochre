import { formatHumanCode, HumanCodePrefixMissingError } from '@repo/core';
import type { HumanCodeKind } from '@repo/core';
import { and, eq, isNull, sql } from 'drizzle-orm';

import { db } from './client';
import { setting } from './schema/ops';

/**
 * The transaction handle phase 3's client hands to db.transaction(...) — derived, not
 * invented, so it tracks the drizzle driver type exactly. `db` and `dbUnpooled` share the
 * type, so a caller may pass either's transaction.
 */
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** One Postgres sequence per code kind (migration 0009). Closed map — DM-03. */
const SEQUENCE_BY_KIND: Record<HumanCodeKind, string> = {
  ORDER: 'order_number_seq',
  PIECE: 'piece_code_seq',
  COMMISSION: 'commission_ref_seq',
  COA: 'coa_number_seq',
  EDITION: 'edition_code_seq',
};

/**
 * The ONLY sanctioned producer of a human code (DM-03) — Order.orderNumber (5c),
 * Piece.pieceCode, CommissionRequest.commissionRef (5d), COA.coaNumber (5d),
 * Edition.editionCode. A client never supplies one.
 *
 * Runs INSIDE the caller's transaction (never opens its own): the code is allocated in the
 * same transaction that writes the row it names, so a failed write never strands a code on
 * a committed row. A ROLLED-BACK transaction still burns the sequence number — that is the
 * accepted cost of the mechanism DM-03 mandates (monotonic, unique, never reused; gaps are
 * fine). Do not "fix" it with a counter table: that is a row lock on every checkout.
 *
 * The prefix is read from the 'humanCodePrefix' Setting ROW — jsonb string "LO" at launch —
 * never a literal (D3: the brand is a placeholder). Missing/soft-deleted/non-string row ⇒
 * HumanCodePrefixMissingError; there is deliberately NO fallback to "LO".
 */
export async function nextHumanCode(tx: Tx, kind: HumanCodeKind): Promise<string> {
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

  const sequenceName = SEQUENCE_BY_KIND[kind];
  const result = await tx.execute(sql`SELECT nextval(${sequenceName}::regclass) AS "n"`);
  const raw = (result.rows[0] as { n: string | number | bigint }).n;
  return formatHumanCode(prefix, kind, Number(raw)); // formatHumanCode refuses anything unsafe
}
