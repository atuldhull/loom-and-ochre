/**
 * `@repo/core/runbook` — the Console's Runbook, as pure data and pure functions (phase 34e).
 *
 * Reachable only at this subpath, NEVER from the core barrel, exactly like `actions` and `authz`:
 * the barrel is pulled into the public storefront bundle and the Runbook is Console-only (NN-07).
 */
export { RunbookEntryInvalidError } from './errors';
export {
  coveredActionNames,
  entryById,
  entryForRoute,
  parseRunbookEntry,
  routeMatchScore,
  uncoveredGuardedActions,
  type RunbookBlock,
  type RunbookEntry,
} from './registry';
