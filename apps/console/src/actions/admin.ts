import 'server-only';

import {
  ActionRefusedError,
  IdempotencyKeySchema,
  type ActionContext,
  type ActionHandlerResult,
  type Tx,
} from '@repo/core/actions';
import {
  readLockdown,
  writeLockdown,
  type LockdownState,
} from '@repo/db/repositories/admin-lockdown';
import { type Executor as SessionExecutor } from '@repo/db/repositories/admin-session';
import { z } from 'zod';

import { createAdminAlertWriter } from '../server/alerts';
import { lockStudioCore } from '../server/lock-studio';

import { defineAction } from './_kernel/define-action';

/**
 * actions/admin — the KILL SWITCH: `admin.lockStudio` and `admin.unlockStudio` (phase 33f; PRD
 * §24.5.7 `SEC-242`/`SEC-243`/`SEC-244`, X-24-01; canon §8.2 #38 `Setting`, NN-07).
 *
 * *One tap from her phone freezes every admin mutation in the system — and the shop keeps selling.*
 * The freeze is enforced in the write kernel (`_kernel/define-action.ts`), scoped to admin modes; the
 * storefront writes through a SEPARATE path (`apps/storefront/src/actions/_mutation.ts`) that never
 * reads the lockdown, so browse / cart / checkout / capture / webhooks all keep working (`SEC-242`,
 * AC 4). **The asymmetry is deliberate (`SEC-243`): LOCK is one ungated tap; UNLOCK is guarded**
 * (full sign-in + a typed `UNLOCK` + a fresh passkey + a five-minute cool-down, `SEC-244`).
 *
 * **The `SEC-242` "closes the admin sign-in path" clause is resolved, not implemented literally**
 * (spec §2.2.1): taken literally it contradicts `SEC-244` (which needs a full sign-in to unlock) and
 * would brick the studio forever. So while locked, sign-in still COMPLETES — but the session it mints
 * can do exactly ONE thing, `admin.unlockStudio`; every other admin mutation is refused `STUDIO_LOCKED`
 * by the kernel. That preserves what `SEC-242` defends (a stolen Google account or passkey gains an
 * attacker nothing) without closing the only door back in. **Flagged as a canon wording gap.**
 *
 * Both actions register through `defineAction` (the ONE write path) and are reached by `import
 * './admin'` in `product.ts`, so `listActions()` — and the adversarial suite — cover them.
 */

/** What the caller gets back — enough for the surface to reflect the new state. */
type LockdownEntity = {
  readonly locked: boolean;
  readonly lockedAt: string | null;
  readonly unlockedAt: string | null;
};

function toEntity(state: LockdownState): LockdownEntity {
  return { locked: state.locked, lockedAt: state.lockedAt, unlockedAt: state.unlockedAt };
}

/**
 * The kernel hands a handler the narrow core `Tx` port (execute-only), but the session and alert
 * stores are query-builder based. The runtime object IS a full Drizzle transaction (the kernel runs
 * `dbUnpooled.transaction`), so this is the one place the console layer — which owns the ORM —
 * widens the port back. Runtime-safe; both stores take the same `Pick<db,'select'|'insert'|'update'>`.
 */
function asStoreExecutor(tx: Tx): SessionExecutor {
  return tx as unknown as SessionExecutor;
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// admin.lockStudio — ONE TAP. No typed confirm, no step-up (SEC-243).
// ─────────────────────────────────────────────────────────────────────────────────────────────

const LockStudioSchema = z
  .object({
    // No `reason`, no `confirmed`, no `stepUp` — locking is the SAFE direction and must be frictionless
    // (SEC-243). The envelope's `idempotencyKey` is the only field (a double-tap on a flaky phone must
    // not lock twice — though locking is idempotent anyway).
    idempotencyKey: IdempotencyKeySchema,
  })
  .strict();

export const lockStudio = defineAction<z.output<typeof LockStudioSchema>, LockdownEntity>({
  id: 'admin.lockStudio',
  capability: 'security.lock',
  // NOT guarded, NO stepUpClass: the panic button asks nothing of her but the tap (SEC-243).
  guarded: false,
  reasonRequired: false,
  // SM-11: Console only. Studio never locks (its capability set is a strict subset).
  studio: false,
  // Unlock is the inverse, not an `audit.undo` — locking is not an undoable content edit.
  undoable: false,
  auditEntity: 'AdminUser',
  // The alert is KILL_SWITCH_USED on BOTH channels with a LOCKED/RELEASED outcome — the registry's
  // `alert` field only speaks the 4-type EMAIL-only vocabulary, so the handler emits it directly.
  versioned: false,
  schema: LockStudioSchema,
  handler: lockStudioHandler,
});

async function lockStudioHandler(
  context: ActionContext,
  tx: Tx,
): Promise<ActionHandlerResult<LockdownEntity>> {
  // The SHARED lock routine (server/lock-studio) — the SAME one 33g's session-less alert link calls.
  // The kernel writes the ONE AuditLog row around this, against `AdminUser`/`context.actorId`.
  const result = await lockStudioCore(tx, {
    lockedBy: context.actorId,
    source: 'CONSOLE',
    at: context.at,
    ip: context.ip,
    userAgent: context.userAgent,
  });
  return {
    before: result.before,
    after: result.after,
    entity: toEntity(result.after),
    entityId: context.actorId,
  };
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// admin.unlockStudio — GUARDED. Typed UNLOCK + passkey step-up + a 5-minute cool-down (SEC-244).
// ─────────────────────────────────────────────────────────────────────────────────────────────

/** `UNLOCK`, compared case- AND punctuation-insensitively (§24.4.5 — testing attention, not typing). */
const UNLOCK_WORD = 'unlock';

/** Strip to letters/digits, lowercased: `"Unlock."` and `"un-lock"` both become `"unlock"`. */
function normaliseConfirmation(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

const UnlockStudioSchema = z
  .object({
    // A typed VALUE the owner writes, NOT a boolean `confirmed` (AC-S5's forged-key list): the server
    // checks the text, so a `{confirmed:true}` authorises nothing.
    typedConfirmation: z.string().min(1),
    idempotencyKey: IdempotencyKeySchema,
  })
  .strict();

export const unlockStudio = defineAction<z.output<typeof UnlockStudioSchema>, LockdownEntity>({
  id: 'admin.unlockStudio',
  capability: 'security.unlock',
  // Guarded: typed confirmation (checked in the handler) + a fresh passkey step-up (the gate, via
  // stepUpClass). MAINTENANCE is the closest existing class — a global system-state change — and it
  // is deliberately NOT in COOLDOWN_BLOCKED, so a recovery-code sign-in can still unlock. Flagged.
  guarded: true,
  stepUpClass: 'MAINTENANCE',
  reasonRequired: false,
  studio: false,
  undoable: false,
  auditEntity: 'AdminUser',
  versioned: false,
  schema: UnlockStudioSchema,
  handler: unlockStudioHandler,
});

async function unlockStudioHandler(
  context: ActionContext,
  tx: Tx,
  input: z.output<typeof UnlockStudioSchema>,
): Promise<ActionHandlerResult<LockdownEntity>> {
  // The typed confirmation, checked in the handler (a typed value, never an authorisation flag).
  if (normaliseConfirmation(input.typedConfirmation) !== UNLOCK_WORD) {
    throw new ActionRefusedError(
      'UNLOCK_CONFIRMATION_INVALID',
      'Type the word UNLOCK to confirm you mean to reopen the studio.',
    );
  }

  const current = await readLockdown(tx);

  // Idempotent: unlocking an already-open studio succeeds and changes nothing (no spurious cool-down,
  // no RELEASED alert for an event that did not happen).
  if (!current.locked) {
    return { before: current, after: current, entity: toEntity(current), entityId: context.actorId };
  }

  const next: LockdownState = {
    locked: false,
    lockedAt: current.lockedAt,
    lockedBy: current.lockedBy,
    source: current.source,
    reason: current.reason,
    // Starts the 5-minute cool-down the kernel enforces (SEC-244): nothing admin-mode changes yet.
    unlockedAt: context.at.toISOString(),
  };
  await writeLockdown(tx, next, context.actorId);

  // "Alerts every contact" is a ROW, not a sentiment (SEC-244/250): KILL_SWITCH_USED, outcome
  // RELEASED, both channels — an attacker who somehow unlocks must not be able to do it in silence.
  await createAdminAlertWriter(asStoreExecutor(tx)).writeKillSwitchUsed({
    adminUserId: context.actorId,
    outcome: 'RELEASED',
    at: next.unlockedAt as string,
    ip: context.ip,
    userAgent: context.userAgent,
    source: 'CONSOLE',
  });

  return { before: current, after: next, entity: toEntity(next), entityId: context.actorId };
}
