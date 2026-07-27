import 'server-only';

import {
  IdempotencyKeySchema,
  ReasonSchema,
  registerAction,
  ActionRefusedError,
  PublishGateFailedError,
  StaleVersionError,
  type ActionContext,
  type ActionDefinition,
  type ActionResult,
  type ActionRunner,
  type Tx,
} from '@repo/core/actions';
import {
  can,
  deriveMode,
  deriveSystemStates,
  type ActorMode,
  type SystemStateSnapshot,
} from '@repo/core/access';
import type { AdminActionSpec } from '@repo/core/authz';
import { ADMIN_ACTION_DENIED_ACTION } from '@repo/db/repositories/admin-audit';
import { findByIdempotencyKey } from '@repo/db/repositories/audit';

import { adminAlerts } from '../../server/alerts';
import { consoleDatabase } from '../../server/database';
import {
  cooldownUntil,
  readLockdownState,
  STUDIO_LOCKED_MESSAGE,
  studioCooldownMessage,
  type LockdownState,
} from '../../server/lockdown';
import { checkAdminSignInLimit } from '../../server/rate-limit';
import {
  AdminActionDeniedError,
  OPAQUE_DENIAL_CODE,
  assertAdminAction as defaultAssertAdminAction,
  type AdminContext,
  type AssertAdminAction,
} from '../_guard';

import { withAudit, withDenialAudit } from './audit';

/**
 * actions/_kernel/define-action — **THE ONE WRITE PATH. There is no second way to write.**
 * (phase 32c §2.3; PRD §24.5.4 `SEC-225`…`SEC-229`, `docs/prd/05-pages-admin-and-dashboard.md`
 * §10.3.)
 *
 * `defineAction(def)` registers an action and returns the ONE callable behind it. A mutation that
 * bypasses it fails review, and `scripts/check-one-write-path.ts` fails the build.
 *
 * **THE ORDER BELOW IS THE SECURITY PROPERTY** (§24.5.4), not a style choice:
 *
 *  1. Load the session SERVER-SIDE from the `__Host-admin_session` cookie — `assertAdminAction`
 *     (phase 31). It already does the cookie read, the revoked / absolute / idle clocks, the
 *     `AdminPrincipal` build from the database, and `evaluateAdminAction`, which covers the
 *     passkey factor, setup completeness, the recovery cool-down and **per-class step-up
 *     freshness**. This file re-implements none of it.
 *  2. Derive the mode — `deriveMode` (32a). Never asserted, never read from a payload.
 *  3. Check the capability — `can(mode, capability, states, degraded)` (32a). **Deny wins.**
 *  4. Demand a reason where the definition requires one. *(Step-up is NOT re-checked here —
 *     step 1 already did it, per class, against `factorsJson.stepUpAt[class]`.)*
 *  5. Check entity ownership / scope (`SEC-229`, matrix **O**). Out of scope gets the SAME
 *     generic denial as a missing capability — never a 403 that confirms the record exists.
 *  6. **Only then** parse the payload. Authorisation precedes validation, deliberately, so the
 *     adversarial suite can call every action with an empty or forged payload and still be denied.
 *  7. Velocity limits — **phase 32e**. The seam is the comment below and nothing else.
 *  8. Idempotency, keyed and persisted in the SAME transaction as the effect (DM-11).
 *  9. `dbUnpooled.transaction(...)`: handler → `withAudit()` → commit.
 * 10. Return `{ ok: true, entity, auditId }`.
 *
 * **Middleware is never the authorisation layer** (`SEC-226`, CVE-2025-29927). **Client-supplied
 * `isAdmin`, `mode`, `role`, `confirmed`, `stepUp` are never read** — there is no parameter that
 * could carry them into the gate, and the strict schema rejects them at step 6 (`AC-S5`).
 *
 * **THE SIGNATURE IS `(input, request)`, NOT A BARE NEXT SERVER ACTION**, and that is phase 30d's
 * ruling applied again: every auth-path module in this app takes the four-field `AdminActionRequest`
 * rather than reaching for `next/headers`, so the whole write path is callable from a spec with an
 * ordinary `Request` and nothing on it depends on Next's request scope. `runAdminActionRoute` +
 * `adminActionRequest(request)` is how HTTP reaches it. Reported.
 */

/** `_context.md` §8 sketches the wrapper as `mutation(...)`. One wrapper, two names, no fork. */
export { defineAction as mutation };

/** `SEC-228`'s opaque refusal, as an action RESULT rather than an HTTP body. */
const NOT_PERMITTED_MESSAGE = "You can't do that.";

/**
 * The seams a spec replaces. Production uses the real ones; nothing here is configurable at
 * runtime, and none of these can be reached from a payload.
 */
export type DefineActionDeps = {
  readonly assertAdminAction: AssertAdminAction;
  readonly now: () => Date;
  /**
   * The system-state half of the decision (§24.1.2), as ONE value — `{ states, degraded }`
   * together, never `states` alone with a hand-written `{}` (32a's note to this phase: an
   * explicitly empty `degraded` record reads as "no bad news" and ALLOWS).
   *
   * **[ASSUMPTION] The production default is "nothing unusual is happening".** There is no
   * `Setting.maintenanceMode` row and no health checker in this tree yet; both arrive with their
   * own phases, and inventing a Setting here would be a schema change without a migration. The
   * seam is a parameter precisely so wiring the real sources is one line — and the
   * `MAINTENANCE_READ_ONLY` mapping below is real, and is tested through it today.
   */
  readonly systemStates: () => SystemStateSnapshot;
  /** The transaction the mutation and its ledger row share. `dbUnpooled` — canon, for `FOR UPDATE`. */
  readonly transaction: <T>(run: (tx: Tx) => Promise<T>) => Promise<T>;
  readonly alerts: Pick<typeof adminAlerts, 'writeActionAlert'>;
  /**
   * Phase 32e §2.3 — the HARD deletion velocity limit, keyed on the acting AdminUser (5/hour).
   * `'DENY'` when over the limit or both counter tiers are unreachable (fails closed, `SEC-238`).
   * Injectable so "over the limit" and "both tiers down" are ordinary test cases.
   */
  readonly checkDeletionLimit: (actorId: string) => Promise<'ALLOW' | 'DENY'>;
  /**
   * Phase 32e §2.3 — the SOFT mutation velocity limit, keyed on the session (30/minute). `'DENY'`
   * over the limit or both tiers down (fails closed). Soft: the caller continues after a fresh
   * step-up (see the seam). Injectable for the same reason as its sibling.
   */
  readonly checkMutationLimit: (sessionId: string) => Promise<'ALLOW' | 'DENY'>;
  /**
   * Phase 33f — the KILL SWITCH state, read on every admin mutation. **FAILS OPEN** (the default
   * resolves to `UNLOCKED` on any read error — `server/lockdown.ts`): a lockdown-read hiccup must
   * never deny a write, the OPPOSITE of the intent-token nonce. Injectable so a spec exercises the
   * locked / cool-down branches WITHOUT writing the GLOBAL `Setting` row the parallel suite shares.
   */
  readonly readLockdown: () => Promise<LockdownState>;
};

/**
 * Phase 33f — the two actions that may run WHILE the studio is locked. `admin.unlockStudio` is the
 * door back in (SEC-244); `admin.lockStudio` stays reachable so the panic button is idempotent and
 * the safe direction is never itself blocked (SEC-243). Every OTHER admin mutation is `STUDIO_LOCKED`.
 */
const LOCKDOWN_EXEMPT_ACTIONS: ReadonlySet<string> = new Set([
  'admin.unlockStudio',
  'admin.lockStudio',
]);

/**
 * Is this an ADMIN mode? The lockdown freezes admin mutations ONLY — the storefront writes through a
 * SEPARATE kernel (`apps/storefront/src/actions/_mutation.ts`, mode `STOREFRONT`) that never reaches
 * here, so a locked studio still sells (SEC-242, AC 4). This kernel only ever derives an admin mode
 * (its gate refuses every non-ADMIN origin before the cookie is read), but the guard is explicit so
 * the "customers unaffected" property is auditable in one line rather than inferred.
 */
function isAdminMode(mode: ActorMode): boolean {
  return mode.startsWith('OWNER_') || mode.startsWith('STAFF_');
}

const DEFAULT_DEPS: DefineActionDeps = {
  assertAdminAction: defaultAssertAdminAction,
  now: () => new Date(),
  systemStates: () =>
    deriveSystemStates({ previewToken: false, maintenanceMode: false, health: {} }),
  transaction: (run) => consoleDatabase.dbUnpooled.transaction((tx) => run(tx)),
  alerts: adminAlerts,
  checkDeletionLimit: (actorId) => checkAdminSignInLimit('DELETION_PER_ACTOR', actorId),
  checkMutationLimit: (sessionId) => checkAdminSignInLimit('MUTATION_PER_SESSION', sessionId),
  // Phase 33f — reads Postgres (the system of record), fails OPEN. See `server/lockdown.ts`.
  readLockdown: readLockdownState,
};

/**
 * REGISTER ONE ACTION AND RETURN ITS ONE CALLABLE.
 *
 * Registration happens at module load, which is where a duplicate id throws — phase 44's
 * `check-studio-subset.ts` assumes exactly one definition site per action id.
 */
export function defineAction<I, E>(
  definition: ActionDefinition<I, E>,
  overrides: Partial<DefineActionDeps> = {},
): ActionRunner<E> {
  const deps: DefineActionDeps = { ...DEFAULT_DEPS, ...overrides };

  /**
   * What phase 31's gate decides against. `spec.guarded = def.stepUpClass` is what makes step-up
   * PER CLASS (`SEC-ADM-07`) and what makes the recovery cool-down (`COOLDOWN_BLOCKED`) apply.
   * **`guarded` (a boolean, about the UI's typed confirmation and the reason) is a different
   * question and is never folded into this.**
   */
  const spec: AdminActionSpec =
    definition.stepUpClass === undefined
      ? { name: definition.id, mutating: true }
      : { name: definition.id, mutating: true, guarded: definition.stepUpClass };

  const run: ActionRunner<E> = async (input, request) => {
    // ---- 1. THE SESSION, SERVER-SIDE. Never from the payload. --------------------------------
    let admin: AdminContext;
    try {
      admin = await deps.assertAdminAction(spec, request);
    } catch (error: unknown) {
      if (error instanceof AdminActionDeniedError) return fromGateDenial(error);
      throw error;
    }

    const at = deps.now();

    // ---- 2. THE MODE, DERIVED. ---------------------------------------------------------------
    // `origin: 'ADMIN'` is a FACT the gate established one step ago — it refused every request
    // whose `Origin` header was not `ADMIN_ORIGIN`, before it read the cookie. The subject type
    // and the factors came out of the database, not out of a constant.
    const mode = deriveMode({
      origin: 'ADMIN',
      session: { subjectType: admin.subjectType, role: admin.role },
      factors: { google: admin.factors.google, passkey: admin.factors.passkey },
    });

    const context: ActionContext = {
      actionId: definition.id,
      actorId: admin.adminUserId,
      sessionId: admin.sessionId,
      mode,
      auditMode: 'CONSOLE',
      at,
      ip: admin.ip,
      userAgent: admin.userAgent,
      reason: null,
      idempotencyKey: '',
      // The DB-read per-class step-up timestamps — `audit.undo` enforces the INHERITED class.
      stepUpAt: admin.factors.stepUpAt,
    };

    // ---- 2a. THE KILL SWITCH (phase 33f; SEC-242/243/244, X-24-01). --------------------------
    // Immediately after the mode is derived, before the capability check, and SCOPED TO ADMIN
    // MODES. The storefront's writes go through a SEPARATE kernel that never reaches here, so a
    // locked studio still sells — this guard keys off "is this an admin mutation?", NEVER off "is
    // there a lockdown?", which is the difference between freezing the studio and closing the shop.
    //
    // The lockdown read FAILS OPEN (`readLockdownState` returns UNLOCKED on any error): refusing
    // every admin write because a read hiccuped is the outage SEC-242 forbids — the exact OPPOSITE
    // of 33b's fail-closed intent-token nonce. `admin.unlockStudio` is the door back in (SEC-244)
    // and `admin.lockStudio` stays reachable (idempotent panic button), so both are exempt.
    if (isAdminMode(mode) && !LOCKDOWN_EXEMPT_ACTIONS.has(definition.id)) {
      const lockdown = await deps.readLockdown();
      if (lockdown.locked) {
        await recordDenial(deps, context, definition, 'STUDIO_LOCKED');
        return { ok: false, code: 'STUDIO_LOCKED', lockedAt: lockdown.lockedAt, message: STUDIO_LOCKED_MESSAGE };
      }
      // The 5-minute cool-down after a release (SEC-244) sits in the SAME place — an admin-mode
      // mutation waits it out; customers, on the other kernel, never see it.
      const until = cooldownUntil(lockdown, at);
      if (until !== null) {
        await recordDenial(deps, context, definition, 'STUDIO_COOLDOWN');
        return { ok: false, code: 'STUDIO_COOLDOWN', until: until.toISOString(), message: studioCooldownMessage() };
      }
    }

    // ---- 3. THE CAPABILITY. Deny wins. -------------------------------------------------------
    const snapshot = deps.systemStates();
    if (!can(mode, definition.capability, snapshot.states, snapshot.degraded)) {
      // Anything that reaches this line is FULLY AUTHENTICATED: `evaluateAdminAction` allows a
      // passkey-less or setup-incomplete session only for the `BOOTSTRAP_ALLOWED` /
      // `SETUP_ALLOWED` names, and no registered action is one of those. So the actionable
      // `MAINTENANCE_READ_ONLY` may be disclosed here — to her, at her own Console, and to
      // nobody else (`SEC-228`).
      const maintenanceOnly =
        snapshot.states.includes('MAINTENANCE') &&
        can(mode, definition.capability, [], snapshot.degraded);

      await recordDenial(deps, context, definition, maintenanceOnly ? 'MAINTENANCE' : 'NOT_PERMITTED');

      return maintenanceOnly
        ? {
            ok: false,
            code: 'MAINTENANCE_READ_ONLY',
            message: 'The shop is in a maintenance window, so nothing can be changed right now.',
          }
        : notPermitted();
    }

    // ---- 4. THE REASON. Step-up is NOT re-checked here; step 1 already did it, per class. -----
    const reason = readReason(input);
    if (definition.reasonRequired && reason === null) {
      await recordDenial(deps, context, definition, 'REASON_REQUIRED');
      return notPermitted();
    }

    // ---- 5. OWNERSHIP / SCOPE (`SEC-229`, matrix column O). ----------------------------------
    // Runs on the RAW payload, before validation, because authorisation precedes validation. An
    // out-of-scope record gets the same generic denial as a missing capability: no IDOR oracle.
    if (definition.scope !== undefined && !(await definition.scope(context, input))) {
      await recordDenial(deps, context, definition, 'OUT_OF_SCOPE');
      return notPermitted();
    }

    // ---- 6. THE PAYLOAD, at last. Strict: unknown keys are REJECTED, not stripped. ------------
    const parsed = definition.schema.safeParse(input);
    if (!parsed.success) {
      return {
        ok: false,
        code: 'INVALID_INPUT',
        message: "I couldn't save that — some of what was sent isn't something I can store.",
      };
    }
    const payload = parsed.data;

    // ---- 7. Velocity limits — phase 32e §2.3. ------------------------------------------------
    // THE COUNTING RULE: this runs AFTER the gate (steps 1-6), so a call refused at the gate never
    // reaches here and never consumes velocity budget — the failed-admin burst counter and the
    // SEC-228 denial dedupe already cover those. A call that gets this far has passed authz,
    // capability, reason, scope and the strict schema; it is about to mutate.
    //
    // DELETION is HARD: 5/hour/actor, derived from the DEFINITION's capability (never a hard-coded
    // id list — a deletion action added in a later phase is limited with no edit). At most 5
    // succeed; the 6th is blocked and the action's owner alert fires via recordDenial. The limiter
    // fails closed (both counter tiers down ⇒ DENY). The SOFT 30/min/session mutation limit is the
    // next 32e increment; its bucket (MUTATION_PER_SESSION) already exists.
    const isDeletion =
      definition.capability === 'catalogue.delete' || definition.capability === 'media.delete';
    if (isDeletion && (await deps.checkDeletionLimit(context.actorId)) === 'DENY') {
      await recordDenial(deps, context, definition, 'DELETION_LIMIT_REACHED');
      return {
        ok: false,
        code: 'DELETION_LIMIT_REACHED',
        message:
          "That's a lot of removals in a short time, so deletions are paused for a little while — " +
          'it guards against a runaway mistake. Try again shortly.',
      };
    }

    // SOFT mutation limit: 30/minute/session. NOT a block. A caller who has proved a second factor
    // THIS minute is not the runaway script this guards against, so a FRESH step-up of ANY class
    // bypasses it — which is exactly how the limit "clears": the UI prompts a step-up, the session
    // gains a fresh `stepUpAt`, and the next call sails through (a guarded action, which always
    // carries a fresh step-up, is never soft-limited; the deletion cap above is its operative
    // limit). Otherwise the 31st mutation in the minute is refused `VELOCITY_SOFT_LIMIT` and
    // audited (one deduped row); phases 34+ render the interstitial.
    const minuteStartMs = Math.floor(at.getTime() / 60_000) * 60_000;
    const hasFreshStepUp = Object.values(admin.factors.stepUpAt).some(
      (iso) => Date.parse(iso) >= minuteStartMs,
    );
    if (!hasFreshStepUp && (await deps.checkMutationLimit(context.sessionId)) === 'DENY') {
      await recordDenial(deps, context, definition, 'VELOCITY_SOFT_LIMIT');
      return {
        ok: false,
        code: 'VELOCITY_SOFT_LIMIT',
        message: "You're moving quickly — confirm it's you with your passkey to keep going.",
      };
    }

    // ---- 8/9. Idempotency, the handler and the ledger row, in ONE transaction. ----------------
    const idempotencyKey = readIdempotencyKey(input);
    const withEnvelope: ActionContext = { ...context, reason, idempotencyKey };

    try {
      return await runTransaction(deps, definition, withEnvelope, payload);
    } catch (error: unknown) {
      if (error instanceof StaleVersionError) return fromStaleVersion(error);

      // Phase 35c — `product.publish` re-ran the gate and it refused. The transaction rolled back
      // (the Product stays DRAFT) and EVERY unmet condition rides in the payload (ADM-003). Like
      // `StaleVersionError`, this is a structured domain refusal, not the flat `ActionRefusedError`.
      if (error instanceof PublishGateFailedError) {
        return {
          ok: false,
          code: 'PUBLISH_GATE_FAILED',
          failures: error.failures,
          message: error.message,
        };
      }

      // A handler-side DOMAIN refusal (phase 32d): the caller was authorised and the transaction
      // rolled back, so nothing was written — a sold Piece stays on the site, a reserved Piece is
      // held by a live checkout. The owner sees the real, actionable code and copy; there is no
      // override, so there is nothing to retry differently.
      if (error instanceof ActionRefusedError) {
        return { ok: false, code: error.refusalCode, message: error.message };
      }

      // A handler-side GATE denial (phase 32e): `audit.undo` runs the INHERITED gate inside its
      // handler — the inherited step-up class, and the SEC-229 scope check on the client-supplied
      // `auditId`. A failure throws before any write, the transaction rolls back (nothing written),
      // and the caller sees the same opaque `NOT_PERMITTED` a stranger would, or the actionable
      // `STEP_UP_REQUIRED` an owner would — decided by `denialBodyFor`, re-spelled here.
      if (error instanceof AdminActionDeniedError) {
        return fromGateDenial(error);
      }

      // THE RACE, and the unique index is the BACKSTOP rather than the mechanism. Two identical
      // calls arriving together both found no row at step 8, both mutated, and this one lost on
      // `uq_auditlog_idempotencykey` at INSERT. Postgres made it wait for the winner to commit,
      // so the winner's row is readable now: re-read it and answer with the WINNER's result.
      // Exactly one mutation, exactly one ledger row, no 500, no unique-violation stack trace.
      if (isIdempotencyConflict(error)) {
        const replay = await deps.transaction((tx) =>
          findByIdempotencyKey(tx, {
            actorId: withEnvelope.actorId,
            action: definition.id,
            idempotencyKey,
          }),
        );
        if (replay !== null) {
          return { ok: true, entity: replay.afterJson as E, auditId: replay.id };
        }
      }

      throw error;
    }
  };

  registerAction(definition, run as ActionRunner<unknown>);

  return run;
}

/**
 * Steps 8, 9 and 10, inside one transaction on `dbUnpooled`.
 *
 * **The replay read is inside the transaction too.** A read on a separate connection would be a
 * second round-trip and a wider window; here the read and the insert see one snapshot.
 */
async function runTransaction<I, E>(
  deps: DefineActionDeps,
  definition: ActionDefinition<I, E>,
  context: ActionContext,
  payload: I,
): Promise<ActionResult<E>> {
  return deps.transaction(async (tx) => {
    // ---- 8. A key that already committed is a REPLAY, not a second mutation. ------------------
    // A mis-tapped Save on a flaky phone connection must not delete a piece twice. The lookup is
    // scoped `("actorId","action","idempotencyKey")`: the key is a client-supplied CORRELATION
    // value, never a privilege, so one caller can never reach another's row by guessing one.
    const replay = await findByIdempotencyKey(tx, {
      actorId: context.actorId,
      action: definition.id,
      idempotencyKey: context.idempotencyKey,
    });
    if (replay !== null) {
      return { ok: true, entity: replay.afterJson as E, auditId: replay.id };
    }

    // ---- 9. The mutation and its ledger row. If the audit write fails, the mutation fails. ----
    const outcome = await definition.handler(context, tx, payload);

    const auditId = await withAudit(tx, {
      at: context.at,
      actorType: 'OWNER',
      actorId: context.actorId,
      mode: context.auditMode,
      // `audit.undo` (32e) overrides these so its ONE ledger row lands on the ORIGINAL entity and
      // carries `undoesAuditId` — a single new append-only row, never an UPDATE, never a cascade.
      entityType: outcome.entityType ?? definition.auditEntity,
      entityId: outcome.entityId,
      action: definition.id,
      beforeJson: outcome.before,
      afterJson: outcome.after,
      reason: context.reason,
      ip: context.ip,
      userAgent: context.userAgent,
      idempotencyKey: context.idempotencyKey,
      undoesAuditId: outcome.undoesAuditId ?? null,
    });

    // `audit.undo` (32e) inherits the UNDONE action's alert, so undoing a price change alerts the
    // owner exactly as the change did — and lands it on the ORIGINAL entity, not on `AuditLog`.
    const alertType = outcome.alert ?? definition.alert;
    if (alertType !== undefined) {
      await deps.alerts.writeActionAlert({
        type: alertType,
        adminUserId: context.actorId,
        actionId: definition.id,
        entityType: outcome.entityType ?? definition.auditEntity,
        entityId: outcome.entityId,
        outcome: 'DONE',
      });
    }

    // ---- 10. 05 §10.3's envelope, and nothing else. -------------------------------------------
    return { ok: true, entity: outcome.entity, auditId };
  });
}

/**
 * `SEC-228` — an AUTHENTICATED caller who was refused is HISTORY: exactly one `AuditLog` row per
 * `(actorId, action, minute)`, collapsed by `uq_auditlog_dedupekey` in the DATABASE.
 *
 * It is written on the pooled client, outside any transaction, deliberately: there is no mutation
 * for it to be atomic with, and a denial that rolled back with the thing it refused would be a
 * denial nobody could find afterwards.
 */
async function recordDenial<I, E>(
  deps: DefineActionDeps,
  context: ActionContext,
  definition: ActionDefinition<I, E>,
  code: string,
): Promise<void> {
  await withDenialAudit(consoleDatabase.db, {
    at: context.at,
    actorType: 'OWNER',
    actorId: context.actorId,
    mode: context.auditMode,
    // The row is about the ADMIN who was refused, not about an entity — at a denial there is no
    // entity, because nothing was reached. The same shape phase 31b's gate denial uses.
    entityType: 'AdminUser',
    entityId: context.actorId,
    action: ADMIN_ACTION_DENIED_ACTION,
    deniedAction: definition.id,
    afterJson: { action: definition.id, code },
    ip: context.ip,
    userAgent: context.userAgent,
  });

  if (definition.alert !== undefined) {
    await deps.alerts.writeActionAlert({
      type: definition.alert,
      adminUserId: context.actorId,
      actionId: definition.id,
      entityType: definition.auditEntity,
      entityId: null,
      outcome: 'DENIED',
    });
  }
}

function notPermitted(): ActionResult<never> {
  return { ok: false, code: 'NOT_PERMITTED', message: NOT_PERMITTED_MESSAGE };
}

/**
 * Phase 31's gate already decided what may be disclosed (`denialBodyFor`): the opaque code to
 * anybody who is not Google **and** passkey **and** active **and** setup-complete, the actionable
 * one to the owner at her own Console. This function only re-spells that verdict in 05 §10.3's
 * result vocabulary — it never widens it.
 *
 * The opaque wire code here is `NOT_PERMITTED` (32c §2.3 prints it verbatim); phase 31b's
 * `ADMIN_ACTION_DENIED` remains the ceremony ROUTES' opaque body. Two transports, one property:
 * both are constant, and neither says which gate refused. Reported.
 */
function fromGateDenial(error: AdminActionDeniedError): ActionResult<never> {
  if (error.body.error === OPAQUE_DENIAL_CODE) return notPermitted();
  if (error.body.error === 'STEP_UP_REQUIRED') {
    return { ok: false, code: 'STEP_UP_REQUIRED', message: 'Tap your passkey to confirm this.' };
  }
  return {
    ok: false,
    code: 'RECOVERY_COOLDOWN',
    until: error.body.until,
    message: 'You used a recovery code recently, so this is paused for 24 hours.',
  };
}

/**
 * `FR-ADMIN-035` / §24.3.13 — **both values, attributed and timed.** No field is silently
 * overwritten, ever, and never on a price. `changedAt` is ISO-8601: the UI formats it ("12:02"),
 * because the server does not know which clock the reader is looking at.
 */
function fromStaleVersion(error: StaleVersionError): ActionResult<never> {
  return {
    ok: false,
    code: 'STALE_VERSION',
    current: error.current,
    submitted: error.submitted,
    changedBy: error.changedBy,
    changedAt: error.changedAt.toISOString(),
    message: 'This changed while you were editing.',
  };
}

/**
 * The reason, read from the RAW payload at step 4 — before validation, because a guarded action
 * with no reason must be refused as a DENIAL (one ledger row) rather than as a validation error.
 * Trimmed; empty is the same as absent.
 */
function readReason(input: unknown): string | null {
  if (input === null || typeof input !== 'object') return null;
  const raw: unknown = (input as { reason?: unknown }).reason;
  if (typeof raw !== 'string') return null;
  const parsed = ReasonSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/**
 * The idempotency key, read from the raw payload. It has already survived the action's own strict
 * schema by the time this runs, so an absent or malformed one is impossible — the fallback exists
 * so the type is honest, not because it can be reached.
 */
function readIdempotencyKey(input: unknown): string {
  if (input === null || typeof input !== 'object') return '';
  const parsed = IdempotencyKeySchema.safeParse((input as { idempotencyKey?: unknown }).idempotencyKey);
  return parsed.success ? parsed.data : '';
}

/**
 * Is this the `uq_auditlog_idempotencykey` unique violation, and not some other `23505`?
 *
 * The driver's error can arrive wrapped, so the cause chain is walked. Being specific matters: a
 * unique violation on a DIFFERENT constraint is a real bug and must keep throwing rather than be
 * quietly answered with somebody else's ledger row.
 */
function isIdempotencyConflict(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current !== null && current !== undefined; depth += 1) {
    const candidate = current as { code?: unknown; constraint?: unknown; message?: unknown; cause?: unknown };
    const isUniqueViolation = candidate.code === '23505';
    const namesTheIndex =
      candidate.constraint === 'uq_auditlog_idempotencykey' ||
      (typeof candidate.message === 'string' &&
        candidate.message.includes('uq_auditlog_idempotencykey'));
    if (isUniqueViolation && namesTheIndex) return true;
    if (namesTheIndex && candidate.code === undefined) return true;
    current = candidate.cause;
  }
  return false;
}
