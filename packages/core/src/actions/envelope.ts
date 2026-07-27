import { z } from 'zod';

/**
 * core/actions/envelope — the three fields 05 §10.3 puts on EVERY action, spelled once.
 *
 * *"Every action takes `idempotencyKey`, `expectedVersion` (where versioned) and `reason` (where
 * guarded), and returns `{ ok, entity, auditId }`."* Three exported schemas rather than three
 * copies per action file: a closed contract that is written down twice is a contract two actions
 * will eventually disagree about.
 */

/**
 * 05 §10.3's correlation value, and DM-11's discipline in one field.
 *
 * **It is a CORRELATION value, never a privilege.** The unique index behind it is
 * `("actorId","action","idempotencyKey")`, so one caller can never replay another's, and the same
 * key from a different actor or for a different action is not a replay at all. Bounded to 200
 * characters because it is client-supplied text that lands in an append-only table with no
 * `DELETE` grant.
 */
export const IdempotencyKeySchema = z.string().trim().min(8).max(200);

/**
 * `FR-ADMIN-035` / SM-12. **Required on every versioned action** — a missing `expectedVersion` is
 * a validation failure, never a licence to overwrite. Phases 4–5 shipped the column as `version`
 * (`int not null default 1`); §24.4.7's `rowVersion` was a marked `[ASSUMPTION]` and is wrong.
 */
export const ExpectedVersionSchema = z.number().int().positive();

/**
 * The reason a guarded action demands. Trimmed, non-empty, and long enough to be a sentence a
 * stranger can read at 11pm rather than a keystroke someone pressed to get past a dialog.
 */
export const ReasonSchema = z.string().trim().min(3).max(500);
