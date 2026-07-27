/**
 * core/audit — the PURE payload rules for the append-only ledger (phase 32b).
 *
 * Reachable only via the `"./audit"` subpath: `import { redactAuditPayload } from
 * '@repo/core/audit'`. Like `core/access`, `core/authz` and `core/admin-auth` it is
 * deliberately absent from the core barrel (`packages/core/src/index.ts`): the barrel is
 * pulled into the PUBLIC storefront bundle by every `import … from '@repo/core'`, and nothing
 * about the admin ledger belongs there (`SEC-201`, canon §6 rule 7).
 *
 * The row shape, the transaction and the SQL are NOT here — `core/` is framework-free, so the
 * writer lives in `actions/_kernel/audit.ts` and the SQL in `db/repositories/audit.ts`.
 */

export {
  AuditPayloadNotSerialisableError,
  isRedactedFieldName,
  REDACTED,
  REDACTED_FIELD_NAMES,
  REDACTED_FIELD_SUFFIXES,
  redactAuditPayload,
} from './redact';
export type { AuditJsonValue } from './redact';

export { ALREADY_UNDONE_MESSAGE, invertPayloads, NOT_UNDOABLE_MESSAGE } from './undo';
