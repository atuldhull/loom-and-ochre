/**
 * core/access — "does this derived mode hold this capability, in this system state?" (phase 32a).
 *
 * REACHABLE ONLY VIA THE `"./access"` SUBPATH: `import { can } from '@repo/core/access'`. Like
 * `core/authz` and `core/admin-auth`, it is DELIBERATELY ABSENT from the core barrel
 * (`packages/core/src/index.ts`): every storefront file that writes `import … from '@repo/core'`
 * pulls that module graph into the PUBLIC bundle, and the strings `OWNER_CONSOLE` and
 * `OWNER_STUDIO` are two of the tokens `SEC-201` part 3 fails the build on
 * (`scripts/check-public-bundle-tokens.ts`).
 *
 * **This is not `core/authz`, and neither replaces the other.** `core/authz` (phase 31) answers
 * *"is this admin session allowed to act at all?"* — active admin → passkey factor → setup
 * complete → recovery cool-down → per-class step-up freshness. `core/access` answers *"does this
 * derived mode hold this capability, in this system state?"* The kernel (32c) calls them in that
 * order. Nothing here imports `evaluateAdminAction`.
 */

export { can, CAPABILITIES, UNMAPPED_ACTIONS } from './capabilities';
export type { Capability } from './capabilities';

export { deriveMode } from './derive-mode';
export type { AccessFactors, AccessSession, DeriveModeInput, Origin, Surface } from './derive-mode';

export {
  ACTOR_MODES,
  DEGRADED_DEPENDENCY_UNKNOWN,
  deriveSystemStates,
  SYSTEM_STATES,
} from './modes';
export type {
  ActorMode,
  DegradedDependencies,
  DependencyName,
  DeriveSystemStatesInput,
  SystemState,
  SystemStates,
  SystemStateSnapshot,
} from './modes';
