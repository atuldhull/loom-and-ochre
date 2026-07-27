import 'server-only';

import { can } from '@repo/core/access';
import {
  ActionRefusedError,
  getAction,
  IdempotencyKeySchema,
  type ActionAlertType,
  type ActionContext,
  type Tx,
} from '@repo/core/actions';
import { stepUpIsFresh } from '@repo/core/authz';
import { ALREADY_UNDONE_MESSAGE, invertPayloads, NOT_UNDOABLE_MESSAGE } from '@repo/core/audit';
import { isUndone, readAuditRowById } from '@repo/db/repositories/audit';
import { z } from 'zod';

import { env } from '../env';

import { AdminActionDeniedError, opaqueDenial } from './_guard';
import { defineAction } from './_kernel/define-action';

/**
 * actions/audit — `audit.undo`, the engine that reverses one ledger row (phase 32e §2.4; canon §6
 * rule 8, PRD §24.4 / 05 §10.3.5, G3).
 *
 * **An undo is a NEW append-only row, never an edit of history.** `undoesAuditId` points at the
 * row it reverses; "has this been undone?" is a PROJECTION (does a later row point here?), never a
 * mutable flag — the `AuditLog` has no `isUndone` column and the `audit_log_immutable()` trigger
 * forbids the `UPDATE` that one would need. The kernel writes that single row around this handler.
 *
 * **Authority is INHERITED from the undone action, and that is the whole subtlety** (G3, whose
 * §24.2.3 capability reads *"derived from the undone action"*). `audit.undo` carries no
 * `stepUpClass` of its own — the class is not knowable until the ledger row is read — so the gate
 * at the kernel's step 1 requires a valid session but no step-up, and THIS handler then re-imposes
 * the undone action's step-up class and its capability's mode grant before it writes anything.
 * Undoing a `PRICE` change therefore demands a fresh `PRICE` passkey exactly as the change did.
 *
 * **Every refusal happens BEFORE the one write.** The kernel runs the handler inside the mutation's
 * transaction and catches what it throws: `opaqueDenial()` (an `AdminActionDeniedError` with the
 * opaque body) for a missing/foreign row and a missing inherited capability, a `STEP_UP_REQUIRED`
 * body for a stale inherited step-up, and `ActionRefusedError` for the domain refusals
 * (`NOT_UNDOABLE`, `ALREADY_UNDONE`). A throw rolls the transaction back, so a refused undo writes
 * nothing at all.
 */

const UndoSchema = z
  .object({
    // The ledger row to reverse, and the ONLY thing the caller says about the target. The entity,
    // the action, the step-up class and the payloads are all read from that row, server-side — the
    // payload names an id, never an authority (DM-11; AC-S5's "the payload is never the authority").
    auditId: z.uuid(),
    // 05 §10.3: every action, without exception. A mis-tapped "Undo" on a flaky connection replays
    // to the same one row rather than writing a second undo.
    idempotencyKey: IdempotencyKeySchema,
  })
  .strict();

export type UndoInput = z.infer<typeof UndoSchema>;

/**
 * | capability        | guarded | stepUpClass | reasonRequired | studio | undoable | versioned |
 * |-------------------|---------|-------------|----------------|--------|----------|-----------|
 * | `catalogue.write` | no      | — (derived) | no             | no     | no       | no        |
 *
 * `capability: 'catalogue.write'` is the REACHABILITY gate and the system-state ceiling only — an
 * undo is a write, so `catalogue.write`'s ⛔ under `MAINTENANCE` pauses undo during a read-only
 * window too. The capability that actually authorises a given undo is the UNDONE action's, checked
 * in the handler (G3). `undoable: false`: undoing an undo is a redo — do it afresh. `versioned:
 * false`: the target is an `auditId`, not a versioned entity, and the entity's own optimistic
 * version gate lives in `applyUndo`. `studio: false`: Console only for now (phase 44 reads this).
 */
export const undoAction = defineAction<UndoInput, unknown>({
  id: 'audit.undo',
  capability: 'catalogue.write',
  guarded: false,
  reasonRequired: false,
  studio: false,
  undoable: false,
  // Default only; the handler always overrides the ledger row's `entityType` with the ORIGINAL
  // entity's, so the undo lands "on that entity" and never on a literal `AuditLog` row.
  auditEntity: 'AuditLog',
  versioned: false,
  schema: UndoSchema,
  handler: undoHandler,
});

async function undoHandler(
  context: ActionContext,
  tx: Tx,
  input: UndoInput,
): Promise<{
  readonly before: unknown;
  readonly after: unknown;
  readonly entity: unknown;
  readonly entityId: string;
  readonly entityType: string;
  readonly undoesAuditId: string;
  readonly alert?: ActionAlertType | undefined;
}> {
  // ---- 1. The row to reverse, read server-side. --------------------------------------------------
  // A row that does not exist and a row that is not the caller's answer with the SAME opaque denial,
  // so `audit.undo` is not an oracle for which audit ids exist (`SEC-229`, no IDOR).
  const original = await readAuditRowById(tx, input.auditId);
  if (original === null) throw opaqueDenial();

  // ---- 2. IDOR: the row must belong to the caller. ----------------------------------------------
  // Single-owner today; defensive for the day a second admin exists. The same opaque denial as a
  // missing row — never a "that isn't yours" that would confirm the row is real.
  if (original.actorId !== context.actorId) throw opaqueDenial();

  // ---- 3. The undone action, from the registry. -------------------------------------------------
  // An id we cannot resolve is an id we cannot invert — treat it as not undoable rather than crash.
  const registered = getAction(original.action);
  if (registered === undefined) {
    throw new ActionRefusedError('NOT_UNDOABLE', NOT_UNDOABLE_MESSAGE);
  }

  // ---- 4. The DERIVED capability's mode grant (G3). ---------------------------------------------
  // The caller's derived mode must hold the UNDONE action's capability — undoing a price change is
  // a price capability, not a general one. The system-state ceiling was already applied to
  // `audit.undo`'s own capability at the kernel's step 3; what is inherited here is the mode grant,
  // so `states: []`. Missing ⇒ the same opaque denial as any out-of-scope capability.
  if (!can(context.mode, registered.capability, [])) throw opaqueDenial();

  // ---- 5. Undoable? -----------------------------------------------------------------------------
  // `undoable: false` — a sent email, a captured payment, a `product.restore` — leaves nothing to
  // put back. An `undoable` action that declares no `applyUndo` is a definition bug; refuse it as
  // not-undoable rather than call `undefined`.
  if (!registered.undoable || registered.applyUndo === undefined) {
    throw new ActionRefusedError('NOT_UNDOABLE', NOT_UNDOABLE_MESSAGE);
  }

  // ---- 6. Already undone? -----------------------------------------------------------------------
  // The projection, not a flag: does a later row already carry this id as its `undoesAuditId`? A
  // second undo would write a THIRD row and repeat the effect.
  if (await isUndone(tx, input.auditId)) {
    throw new ActionRefusedError('ALREADY_UNDONE', ALREADY_UNDONE_MESSAGE);
  }

  // ---- 7. The INHERITED step-up (canon §6 rule 8). ----------------------------------------------
  // If the undone action named a step-up class, a FRESH assertion of THAT class is required now,
  // even though `audit.undo` carries none of its own. Judged by the gate's exact freshness rule and
  // TTL (`stepUpIsFresh`) so the two can never drift. Stale or absent ⇒ the actionable
  // `STEP_UP_REQUIRED` (this caller is the fully-authenticated owner; the kernel maps the body).
  if (registered.stepUpClass !== undefined) {
    const fresh = stepUpIsFresh(
      context.stepUpAt[registered.stepUpClass],
      env.ADMIN_STEPUP_TTL_MINUTES,
      context.at,
    );
    if (!fresh) {
      throw new AdminActionDeniedError(
        { error: 'STEP_UP_REQUIRED' },
        'A fresh step-up is required to undo this.',
      );
    }
  }

  // ---- 8. THE ONE WRITE. ------------------------------------------------------------------------
  // Every refusal above threw before this line, so a refused undo rolled back with nothing written.
  // `applyUndo` restores the entity (and owns its own optimistic concurrency); the kernel writes the
  // single undo row around this handler.
  const entity = await registered.applyUndo(context, tx, original.entityId, original.beforeJson);

  const inverted = invertPayloads(original);
  return {
    before: inverted.before,
    after: inverted.after,
    entity,
    entityId: original.entityId,
    // The undo row lands on the ORIGINAL entity's type (not `audit.undo`'s `AuditLog` default) and
    // carries `undoesAuditId` — so "exactly two rows for this entity" holds and the projection at
    // step 6 finds it next time.
    entityType: original.entityType,
    undoesAuditId: original.id,
    // Inherit the undone action's owner alert (canon §6 rule 8): undoing a guarded, alerted change
    // raises the same alert the change did. `undefined` for an unalerted action like `product.update`.
    alert: registered.alert,
  };
}
