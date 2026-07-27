import { getAction, listActions, type RegisteredAction } from '@repo/core/actions';
import type { AdminActionSpec } from '@repo/core/authz';

/**
 * THE ADMIN ACTION REGISTRY.
 *
 * Phase 31b shipped it as `Object.freeze({})` and said, verbatim: **"Phase 32 fills it."** This is
 * phase 32c filling it — **by extension, not by forking**. The store itself moved one level down,
 * into framework-free `@repo/core/actions`, for the reason every other closed vocabulary in this
 * build lives there: `defineAction` has to register from `apps/console`, the adversarial suite has
 * to iterate from `tests/`, and phase 44's `check-studio-subset.ts` has to read the same list. One
 * store, three readers, no second registry.
 *
 * `SEC-227`: every server action is a public HTTP endpoint with an enumerable id, so every one of
 * them is declared once — with its capability, its step-up class and its flags — and reached only
 * through `defineAction`, which reaches `assertAdminAction`. **There is no opt-out and no
 * allowlist:** `listActions()` returns every registered action, because that list is the only
 * thing standing between this build and an unaudited write.
 *
 * **WHY THE FROZEN `{}` CONST IS GONE.** A registry that could be pushed onto at runtime would be
 * an authorisation matrix an attacker could edit — which is exactly why 31b froze it. The
 * protection survives in a better form: the store is module-private inside `core/actions`,
 * `listActions()` hands back a fresh array rather than the live map, and the only way in is
 * `defineAction`, which throws at module load on a duplicate id. A `const` snapshot could not have
 * grown as action modules loaded, so it became a function. Reported.
 */

export { getAction, listActions };
export type { RegisteredAction };

/**
 * The registry, projected into the `AdminActionSpec` shape phase 31's `evaluateAdminAction`
 * decides against.
 *
 * **`spec.guarded` is `stepUpClass`, and NOT the `guarded` boolean.** They are two different
 * columns in §24.2.3 and they genuinely differ: `broadcast.send` is guarded (typed confirmation +
 * reason + alert) with NO step-up class. Folding one into the other is the mistake this projection
 * exists to make impossible.
 *
 * Every registered action is `mutating: true` — `defineAction` is the WRITE path, and a read has
 * never gone through it.
 */
export function adminActionRegistry(): Readonly<Record<string, AdminActionSpec>> {
  const specs: Record<string, AdminActionSpec> = {};

  for (const action of listActions()) {
    specs[action.id] =
      action.stepUpClass === undefined
        ? { name: action.id, mutating: true }
        : { name: action.id, mutating: true, guarded: action.stepUpClass };
  }

  return Object.freeze(specs);
}
