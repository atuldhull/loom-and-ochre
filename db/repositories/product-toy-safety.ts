import type { Tx } from '@repo/core/actions';
import { sql } from 'drizzle-orm';

/**
 * db/repositories/product-toy-safety — the `ProductToySafety` UPSERT behind `product.update` for a
 * `toys`-leaf Product (phase 35c §2.3; 35a's 1:1 table, PRD §6.10.2, OQ-15).
 *
 * A child-safety fact has exactly ONE home (35a). This writes it: INSERT the row if the Product
 * has none, else UPDATE only the fields present in the patch. When a `certificationDecision` is
 * written, `decidedByAdminUserId` / `decidedAt` are stamped in the SAME statement — the table gives
 * Aarti's OQ-15 decision an auditable home; it does NOT resolve the compliance question (OQ-15
 * remains open).
 *
 * `hasLoosePartsDeclaration` is `NOT NULL` on the table; the INSERT path needs a value, so an
 * insert that does not carry one defaults it to `false` ("no loose parts declared yet"). Takes the
 * caller's transaction first (canon §6 rule 8). The named CHECKs (35a) still guard every value —
 * safety-plastic eyes below 36 months, a CERTIFIED decision without evidence, etc. — so a bad
 * combination is refused by the database, not smuggled past it.
 */

export type ToySafetyPatch = {
  readonly ageSuitabilityMonths?: number | null;
  readonly hasLoosePartsDeclaration?: boolean;
  readonly fillMaterial?: string | null;
  readonly eyeType?: string | null;
  readonly notUnder3DeclinedReason?: string | null;
  readonly certificationDecision?: string | null;
  readonly certificateReference?: string | null;
  readonly decisionReason?: string | null;
};

export type ToySafetyRow = {
  readonly productId: string;
  readonly ageSuitabilityMonths: number | null;
  readonly hasLoosePartsDeclaration: boolean;
  readonly fillMaterial: string | null;
  readonly eyeType: string | null;
  readonly notUnder3DeclinedReason: string | null;
  readonly certificationDecision: string | null;
  readonly certificateReference: string | null;
  readonly decisionReason: string | null;
};

type Raw = Omit<ToySafetyRow, 'ageSuitabilityMonths'> & {
  ageSuitabilityMonths: number | string | null;
};

function toRow(row: Raw): ToySafetyRow {
  return {
    ...row,
    ageSuitabilityMonths:
      row.ageSuitabilityMonths === null
        ? null
        : typeof row.ageSuitabilityMonths === 'string'
          ? Number.parseInt(row.ageSuitabilityMonths, 10)
          : row.ageSuitabilityMonths,
  };
}

const COLUMNS = sql`"productId", "ageSuitabilityMonths", "hasLoosePartsDeclaration", "fillMaterial", "eyeType", "notUnder3DeclinedReason", "certificationDecision", "certificateReference", "decisionReason"`;

/** Read one Product's toy-safety row, or `null` (ABSENT ⇒ "not recorded", never a default). */
export async function readProductToySafety(
  tx: Tx,
  productId: string,
): Promise<ToySafetyRow | null> {
  const result = await tx.execute(sql`
    SELECT ${COLUMNS} FROM "ProductToySafety"
    WHERE "productId" = ${productId} AND "deletedAt" IS NULL LIMIT 1
  `);
  const row = (result.rows as unknown as readonly Raw[])[0];
  return row === undefined ? null : toRow(row);
}

/** Does this patch carry any toy-safety field? (Empty ⇒ no UPSERT.) */
export function hasToySafetyPatch(patch: ToySafetyPatch): boolean {
  return (
    patch.ageSuitabilityMonths !== undefined ||
    patch.hasLoosePartsDeclaration !== undefined ||
    patch.fillMaterial !== undefined ||
    patch.eyeType !== undefined ||
    patch.notUnder3DeclinedReason !== undefined ||
    patch.certificationDecision !== undefined ||
    patch.certificateReference !== undefined ||
    patch.decisionReason !== undefined
  );
}

/**
 * UPSERT the toy-safety row. `decidedByAdminUserId` / `at` stamp the decision iff the patch writes
 * a `certificationDecision`.
 */
export async function upsertProductToySafety(
  tx: Tx,
  input: {
    readonly productId: string;
    readonly patch: ToySafetyPatch;
    readonly decidedByAdminUserId: string;
    readonly at: Date;
  },
): Promise<ToySafetyRow> {
  const { patch } = input;
  const writingDecision = patch.certificationDecision !== undefined;
  const decidedBy = writingDecision ? input.decidedByAdminUserId : null;
  const decidedAt = writingDecision ? input.at : null;

  // INSERT defaults for a brand-new row; the UPDATE branch touches only present fields.
  const insertHasLooseParts = patch.hasLoosePartsDeclaration ?? false;

  const result = await tx.execute(sql`
    INSERT INTO "ProductToySafety" (
      "productId", "ageSuitabilityMonths", "hasLoosePartsDeclaration", "fillMaterial", "eyeType",
      "notUnder3DeclinedReason", "certificationDecision", "certificateReference", "decisionReason",
      "decidedByAdminUserId", "decidedAt"
    ) VALUES (
      ${input.productId},
      ${patch.ageSuitabilityMonths ?? null},
      ${insertHasLooseParts},
      ${patch.fillMaterial ?? null},
      ${patch.eyeType ?? null},
      ${patch.notUnder3DeclinedReason ?? null},
      ${patch.certificationDecision ?? null},
      ${patch.certificateReference ?? null},
      ${patch.decisionReason ?? null},
      ${decidedBy},
      ${decidedAt === null ? null : decidedAt}
    )
    ON CONFLICT ("productId") DO UPDATE SET
      "ageSuitabilityMonths" = CASE WHEN ${patch.ageSuitabilityMonths === undefined} THEN "ProductToySafety"."ageSuitabilityMonths" ELSE ${patch.ageSuitabilityMonths ?? null} END,
      "hasLoosePartsDeclaration" = CASE WHEN ${patch.hasLoosePartsDeclaration === undefined} THEN "ProductToySafety"."hasLoosePartsDeclaration" ELSE ${patch.hasLoosePartsDeclaration ?? false} END,
      "fillMaterial" = CASE WHEN ${patch.fillMaterial === undefined} THEN "ProductToySafety"."fillMaterial" ELSE ${patch.fillMaterial ?? null} END,
      "eyeType" = CASE WHEN ${patch.eyeType === undefined} THEN "ProductToySafety"."eyeType" ELSE ${patch.eyeType ?? null} END,
      "notUnder3DeclinedReason" = CASE WHEN ${patch.notUnder3DeclinedReason === undefined} THEN "ProductToySafety"."notUnder3DeclinedReason" ELSE ${patch.notUnder3DeclinedReason ?? null} END,
      "certificationDecision" = CASE WHEN ${patch.certificationDecision === undefined} THEN "ProductToySafety"."certificationDecision" ELSE ${patch.certificationDecision ?? null} END,
      "certificateReference" = CASE WHEN ${patch.certificateReference === undefined} THEN "ProductToySafety"."certificateReference" ELSE ${patch.certificateReference ?? null} END,
      "decisionReason" = CASE WHEN ${patch.decisionReason === undefined} THEN "ProductToySafety"."decisionReason" ELSE ${patch.decisionReason ?? null} END,
      "decidedByAdminUserId" = CASE WHEN ${writingDecision} THEN ${decidedBy} ELSE "ProductToySafety"."decidedByAdminUserId" END,
      "decidedAt" = CASE WHEN ${writingDecision} THEN ${decidedAt === null ? null : decidedAt} ELSE "ProductToySafety"."decidedAt" END,
      "updatedAt" = now(),
      "version" = "ProductToySafety"."version" + 1
    RETURNING ${COLUMNS}
  `);
  return toRow((result.rows as unknown as readonly Raw[])[0]!);
}
