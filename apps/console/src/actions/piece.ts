import 'server-only';

import {
  ActionRefusedError,
  ExpectedVersionSchema,
  IdempotencyKeySchema,
  ReasonSchema,
  StaleVersionError,
  type ActionContext,
  type ActionRefusalCode,
  type Tx,
} from '@repo/core/actions';
import { pieceDeletionRefusal } from '@repo/core/soft-delete';
import { readPieceDeleteFacts, softDeletePiece } from '@repo/db/repositories/product-delete';
import { z } from 'zod';

import { defineAction } from './_kernel/define-action';

/**
 * actions/piece — `piece.softDelete` (phase 32d §2.4).
 *
 * A sold Piece is refused FOREVER (`FR-STUDIO-051`) and a Piece a live checkout is holding is
 * refused until the checkout ends (`FR-STUDIO-053`). Neither refusal has an override: a fresh
 * `DELETION` step-up and a reason do not change the answer, which is why the decision is the pure
 * `pieceDeletionRefusal` fed facts read from Postgres — the kernel already proved the step-up and
 * the reason before this handler ran, and they simply do not enter this decision.
 */

const SoftDeletePieceSchema = z
  .object({
    pieceId: z.uuid(),
    expectedVersion: ExpectedVersionSchema,
    idempotencyKey: IdempotencyKeySchema,
    // `reasonRequired: true` — the strict schema must LIST `reason` (the kernel reads it from the
    // raw payload, but `.strict()` would reject it as unknown otherwise).
    reason: ReasonSchema,
  })
  .strict();

export type SoftDeletePieceInput = z.infer<typeof SoftDeletePieceSchema>;

type PieceDeleteEntity = { readonly id: string; readonly deleted: true };

export const softDeletePieceAction = defineAction<SoftDeletePieceInput, PieceDeleteEntity>({
  id: 'piece.softDelete',
  capability: 'catalogue.delete',
  guarded: true,
  stepUpClass: 'DELETION',
  reasonRequired: true,
  studio: true,
  undoable: true,
  auditEntity: 'Piece',
  alert: 'DELETION',
  versioned: true,
  schema: SoftDeletePieceSchema,
  handler: softDeletePieceHandler,
});

async function softDeletePieceHandler(
  context: ActionContext,
  tx: Tx,
  input: SoftDeletePieceInput,
): Promise<{ before: unknown; after: unknown; entity: PieceDeleteEntity; entityId: string }> {
  const facts = await readPieceDeleteFacts(tx, input.pieceId);
  if (facts === null) {
    // Gone or already deleted — the same generic refusal as an out-of-scope row (no oracle).
    throw new StaleVersionError({
      current: { value: null, version: 0 },
      submitted: { value: { pieceId: input.pieceId } },
      changedBy: 'somebody',
      changedAt: context.at,
    });
  }

  const refusal = pieceDeletionRefusal({
    hasSoldOrderLine: facts.hasSoldOrderLine,
    hasActiveReservation: facts.hasActiveReservation,
  });
  if (refusal !== null) {
    // `pieceDeletionRefusal` returns exactly one of the two ActionRefusalCode values.
    throw new ActionRefusedError(refusal.code as ActionRefusalCode, refusal.message);
  }

  const row = await softDeletePiece(tx, {
    pieceId: input.pieceId,
    expectedVersion: input.expectedVersion,
    deletedBy: context.actorId,
    reason: context.reason ?? input.reason,
  });
  if (row === null) {
    throw new StaleVersionError({
      current: { value: null, version: facts.version },
      submitted: { value: { pieceId: input.pieceId, expectedVersion: input.expectedVersion } },
      changedBy: 'another device',
      changedAt: context.at,
    });
  }

  return {
    before: { deleted: false },
    after: { deleted: true },
    entity: { id: input.pieceId, deleted: true },
    entityId: input.pieceId,
  };
}
