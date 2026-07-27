/**
 * core/access/modes — the two orthogonal vocabularies of PRD §24.1.2, and the derivation of
 * the system-state half (phase 32a §2.1).
 *
 * §24.1.2 is explicit that these are NOT nine points on one scale: an **actor mode** is who you
 * are right now on this origin, and a **system state** is what the system is able to do right
 * now, for everyone. Conflating them is how permission bugs get written, so they are two types.
 *
 * Framework-free like the rest of `core/`: no React, no Next, no ORM, no HTTP, no `any`, no
 * clock and no `process.env`. Every function here is pure and takes its inputs as parameters.
 */

/**
 * Who the caller is, right now, on this origin (§24.1.2, canon §13). Exactly one per request,
 * DERIVED — never asserted, never read from a cookie, never accepted from the client
 * (`FR-MODE-002`; the derivation lives in `./derive-mode`).
 *
 * The three `STAFF_*` members are **dormant at launch** (`FR-MODE-004`, canon §13.7): the values
 * exist and every capability check reads them, but there is no staff UI, no staff session and no
 * way to create a staff user in this build. They are transcribed and tested so that enabling one
 * in year two is a configuration change and not a rewrite.
 */
export type ActorMode =
  | 'VISITOR'
  | 'GUEST'
  | 'CUSTOMER'
  | 'OWNER_CONSOLE'
  | 'OWNER_STUDIO'
  | 'STAFF_EDITOR'
  | 'STAFF_FULFILMENT'
  | 'STAFF_SUPPORT';

/** Every `ActorMode`, for exhaustive iteration in tests and in 32c's registry checks. */
export const ACTOR_MODES: readonly ActorMode[] = [
  'VISITOR',
  'GUEST',
  'CUSTOMER',
  'OWNER_CONSOLE',
  'OWNER_STUDIO',
  'STAFF_EDITOR',
  'STAFF_FULFILMENT',
  'STAFF_SUPPORT',
];

/**
 * What the system is able to do right now, for everyone (§24.1.2).
 *
 * **They COMPOSE.** The site can be in `MAINTENANCE` **and** `DEGRADED` at the same time, so the
 * thing `can()` takes is a SET, not a scalar. There is deliberately **no `NORMAL` member: the
 * empty set IS normal.** A single-valued `SystemState` cannot express `MAINTENANCE ∧ DEGRADED`
 * and is the wrong model.
 */
export type SystemState = 'PREVIEW' | 'MAINTENANCE' | 'DEGRADED';

/** `[]` means "nothing unusual is happening". */
export type SystemStates = readonly SystemState[];

/** Every `SystemState`, for exhaustive iteration in tests. */
export const SYSTEM_STATES: readonly SystemState[] = ['PREVIEW', 'MAINTENANCE', 'DEGRADED'];

/**
 * The dependencies whose health can, on its own, deny a capability (§24.1.3 → `DEGRADED`).
 *
 * `DEGRADED` is **per-dependency**, and that is not optional: canon §13.9 says Cloudinary being
 * down disables media upload/crop/replace while *alt-text editing still works* ("it is our row,
 * not their bytes"), and Sanity being down disables content editing while *commerce editing
 * still works*. **The health of one vendor must never deny a capability that does not depend on
 * it.** Matrix rows C1/C3/C4/C9 vs B2 are exactly this distinction.
 *
 * Redis and search are absent on purpose: canon §13.9 degrades them to a *slower correct path*
 * (Postgres row locks, Postgres FTS), not to a denial, so no capability hangs off them.
 */
export type DependencyName = 'cloudinary' | 'sanity' | 'gateway';

/** `true` means **down**. An absent key means "we have no bad news about this dependency". */
export type DegradedDependencies = {
  readonly cloudinary?: boolean;
  readonly sanity?: boolean;
  readonly gateway?: boolean;
};

/**
 * What `can()` assumes when the caller says `DEGRADED` but names no dependency.
 *
 * §24.1.3 `DEGRADED` → **NEVER**: *"Fail open on an authorisation or rate-limit check — a
 * degraded dependency makes us DENY, never ALLOW"* (OWASP A10). An unspecific "something is
 * broken" therefore denies every dependency-bound capability, and nothing else.
 */
export const DEGRADED_DEPENDENCY_UNKNOWN: DegradedDependencies = {
  cloudinary: true,
  sanity: true,
  gateway: true,
};

/** The whole system-state half of an authorisation decision, in one value. */
export type SystemStateSnapshot = {
  readonly states: SystemStates;
  readonly degraded: DegradedDependencies;
};

export type DeriveSystemStatesInput = {
  /**
   * A signed, session-bound, 30-minute preview token — already VERIFIED by the caller. This
   * function is not a token verifier; it takes the verdict (`true` = a valid token is present).
   */
  readonly previewToken: boolean;
  /** `Setting.maintenanceMode`. The CALLER reads `Setting`; this function does not do I/O. */
  readonly maintenanceMode: boolean;
  /** The health checker's verdict, per dependency. `true` = down. */
  readonly health: DegradedDependencies;
};

/**
 * Derive the composable system states from the preview token, `Setting.maintenanceMode` and
 * dependency health (§24.1.2). **Pure**: it reads nothing, it fetches nothing, it has no clock.
 *
 * `DEGRADED` is present when *any* named dependency is down; WHICH one is down is carried
 * separately in `degraded`, because the answer to "may I write media?" and "may I write the
 * catalogue?" differ under the very same `DEGRADED`.
 */
export function deriveSystemStates(input: DeriveSystemStatesInput): SystemStateSnapshot {
  const states: SystemState[] = [];

  if (input.previewToken) {
    states.push('PREVIEW');
  }

  if (input.maintenanceMode) {
    states.push('MAINTENANCE');
  }

  const degraded: DegradedDependencies = {
    cloudinary: input.health.cloudinary === true,
    sanity: input.health.sanity === true,
    gateway: input.health.gateway === true,
  };

  if (degraded.cloudinary === true || degraded.sanity === true || degraded.gateway === true) {
    states.push('DEGRADED');
  }

  return { states, degraded };
}
