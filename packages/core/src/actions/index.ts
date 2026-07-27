/**
 * core/actions — the action registry's types and the one store behind them (phase 32c).
 *
 * REACHABLE ONLY VIA THE `"./actions"` SUBPATH: `import { listActions } from '@repo/core/actions'`.
 * Like `core/access`, `core/authz`, `core/admin-auth` and `core/audit`, it is DELIBERATELY ABSENT
 * from the core barrel (`packages/core/src/index.ts`): the barrel is pulled into the PUBLIC
 * storefront bundle, and the admin write path has no business being there (`SEC-201` part 3,
 * canon §6 rule 7).
 *
 * The framework-free half lives here. The Next-aware half — cookies, Drizzle, transactions — is
 * `apps/console/src/actions/_kernel/`, and `defineAction` is the only thing that registers.
 */

export { getAction, listActions, registerAction } from './registry';
export type {
  ActionAlertType,
  ActionContext,
  ActionDefinition,
  ActionFailure,
  ActionHandlerResult,
  ActionId,
  ActionRefusalCode,
  ActionRequest,
  ActionResult,
  ActionRunner,
  ActionSuccess,
  AuditEntityName,
  RegisteredAction,
  Tx,
} from './registry';

export {
  ActionDefinitionInvalidError,
  ActionRefusedError,
  AltTextRejectedError,
  DuplicateActionIdError,
  PublishGateFailedError,
  StaleVersionError,
} from './errors';
export type { AltTextRejectionReason, PublishGateFailure } from './errors';

export { ExpectedVersionSchema, IdempotencyKeySchema, ReasonSchema } from './envelope';
