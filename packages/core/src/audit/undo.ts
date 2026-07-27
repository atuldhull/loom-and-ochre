/**
 * core/audit/undo — the PURE rules of the undo engine (phase 32e §2.4).
 *
 * PURE like the rest of `core/audit`: no Drizzle, no Next, no clock, no registry, no `any`. The
 * DB reads (`readAuditRowById`, `isUndone`), the registry lookup (`getAction`), the inherited
 * step-up (`stepUpIsFresh`) and the one transactional write all live in the Console handler
 * (`apps/console/src/actions/audit.ts`); what belongs here is the copy the owner reads and the
 * one payload transform that makes an undo an APPEND rather than an edit of history.
 *
 * Reached at `@repo/core/audit`, absent from the core barrel like the rest of the admin path
 * (`SEC-201`, canon §6 rule 7).
 */

/**
 * Honest, actionable copy (canon §8, Error handling) — shown to the OWNER, who is authorised and
 * for whom the reason is useful, never to a stranger (a stranger was already turned away with the
 * opaque denial before either of these could be reached).
 *
 * `NOT_UNDOABLE`: the undone action's `undoable` flag is `false` — a sent email, a captured
 * payment, a dispatched shipment, an erased record, or a `product.restore` (undoing a restore is
 * a delete, and a delete is guarded — do it afresh). There is nothing to put back.
 */
export const NOT_UNDOABLE_MESSAGE =
  "That one can't be undone — some actions (a sent email, a captured payment, a restore) leave " +
  'nothing to put back. If you need to change it, make the change afresh.';

/**
 * `ALREADY_UNDONE`: a later ledger row already carries this row's id as its `undoesAuditId` (the
 * projection — there is no mutable flag). A second undo would write a THIRD row and simply repeat
 * the effect, so it is refused.
 */
export const ALREADY_UNDONE_MESSAGE =
  'That change was already undone. Undoing it again would just repeat it — make the change afresh instead.';

/**
 * An undo's ledger payloads are the original's, SWAPPED.
 *
 * The undo leaves the state the original arrived at (`afterJson`) and restores the state the
 * original replaced (`beforeJson`), so the undo row reads `before: <what was on the site>`,
 * `after: <what we put back>`. It is ONE new append-only row carrying `undoesAuditId` — never an
 * `UPDATE` of the original, which the `audit_log_immutable()` trigger forbids anyway (canon §6
 * rule 8). The restore of the ENTITY itself is the undone action's `applyUndo`; this only decides
 * what the ledger says happened.
 */
export function invertPayloads(original: {
  readonly beforeJson: unknown;
  readonly afterJson: unknown;
}): { readonly before: unknown; readonly after: unknown } {
  return { before: original.afterJson, after: original.beforeJson };
}
