import 'server-only';

import {
  can,
  deriveMode,
  deriveSystemStates,
  type ActorMode,
  type Capability,
  type SystemStateSnapshot,
} from '@repo/core/access';
import type { AdminActionSpec } from '@repo/core/authz';
import type { ZodType } from 'zod';

import { checkAdminSignInLimit } from '../../server/rate-limit';
import {
  AdminActionDeniedError,
  assertAdminAction as defaultAssertAdminAction,
  type AdminActionRequest,
  type AdminContext,
  type AssertAdminAction,
} from '../_guard';

/**
 * actions/_kernel/define-query — the READ counterpart to `defineAction` (phase 33b §2.3).
 *
 * `previewPriceChange` cannot be a bare exported async function: `scripts/check-one-write-path.ts`
 * fails the build for any exported async function under `actions/**` that the write path did not
 * produce. So a read gets its own wrapper — and, crucially, it runs the SAME authorisation prologue
 * as `defineAction`, in the SAME order, so a "harmless read" is not a hole in the gate:
 *
 *   1. Load the session SERVER-SIDE (`assertAdminAction`, phase 31).
 *   2. Derive the mode (`deriveMode`, 32a) — never asserted, never from the payload.
 *   3. Check the capability (`can`, 32a) — **deny wins**. A read that mints a price-change token
 *      needs `price.write`, the SAME capability the change itself needs (SEC-229; there is no
 *      weaker "preview" capability, because a preview IS the first half of the change).
 *   4. Parse the payload with the action's OWN `.strict()` schema.
 *   5. Rate-limit it — `previewPriceChange` mints a signed token on every call, and an unbounded
 *      token-minting oracle is a gift (`PREVIEW_PER_SESSION`, fail-closed like every bucket).
 *
 * **And then it WRITES NOTHING.** No transaction, no entity row, and no `AuditLog` row: a preview
 * is not a mutation and must never appear in the append-only ledger (AC 5). That is the whole reason
 * this is a second wrapper and not `defineAction` with a flag — the ledger write is not optional in
 * `defineAction`, and here it must not happen at all.
 *
 * `defineQuery` deliberately does NOT register in the action registry: the adversarial suite
 * (32c) iterates MUTATIONS, and a read has no `AuditLog` row, no idempotency key and no undo for it
 * to assert. `check-one-write-path` leaves a `defineQuery`-produced `const` alone for the same
 * reason it leaves a `defineAction` one alone — neither is a bare `export async function`.
 */

/** Everything a read handler is allowed to know about who is calling. Every field derived server-side. */
export type QueryContext = {
  readonly queryId: string;
  readonly actorId: string;
  readonly sessionId: string;
  readonly mode: ActorMode;
  readonly at: Date;
  readonly ip: string | null;
  readonly userAgent: string | null;
};

export type QueryResult<E> =
  | { readonly ok: true; readonly data: E }
  | {
      readonly ok: false;
      readonly code: 'NOT_PERMITTED' | 'INVALID_INPUT' | 'RATE_LIMITED';
      readonly message: string;
    };

export type QueryDefinition<I, E> = {
  readonly id: string;
  readonly capability: Capability;
  /** `.strict()`, like every action schema — an unknown key is a parse failure, never stripped. */
  readonly schema: ZodType<I>;
  readonly handler: (context: QueryContext, input: I) => Promise<E>;
};

export type QueryRunner<E> = (
  input: unknown,
  request: AdminActionRequest,
) => Promise<QueryResult<E>>;

/** The seams a spec replaces. Production uses the real ones; none is reachable from a payload. */
export type DefineQueryDeps = {
  readonly assertAdminAction: AssertAdminAction;
  readonly now: () => Date;
  readonly systemStates: () => SystemStateSnapshot;
  /** The read-path limiter, keyed on the session. `'DENY'` over the limit or both tiers down. */
  readonly checkQueryLimit: (sessionId: string) => Promise<'ALLOW' | 'DENY'>;
};

const DEFAULT_DEPS: DefineQueryDeps = {
  assertAdminAction: defaultAssertAdminAction,
  now: () => new Date(),
  systemStates: () =>
    deriveSystemStates({ previewToken: false, maintenanceMode: false, health: {} }),
  checkQueryLimit: (sessionId) => checkAdminSignInLimit('PREVIEW_PER_SESSION', sessionId),
};

/** `SEC-228`'s opaque refusal, as a query result. A read discloses no more than a mutation does. */
const NOT_PERMITTED_MESSAGE = "You can't do that.";

export function defineQuery<I, E>(
  definition: QueryDefinition<I, E>,
  overrides: Partial<DefineQueryDeps> = {},
): QueryRunner<E> {
  const deps: DefineQueryDeps = { ...DEFAULT_DEPS, ...overrides };

  // A read is `mutating: false` and carries no `guarded` class — a preview needs no step-up (the
  // CHANGE it precedes does, in 33c). The gate still runs in full: origin, session, passkey factor,
  // setup completeness, recovery cool-down.
  const spec: AdminActionSpec = { name: definition.id, mutating: false };

  return async (input, request) => {
    // ---- 1. THE SESSION, SERVER-SIDE. ---------------------------------------------------------
    let admin: AdminContext;
    try {
      admin = await deps.assertAdminAction(spec, request);
    } catch (error: unknown) {
      // Any gate denial — no session, hostile origin, cool-down — is the one opaque refusal. A read
      // is not a place to disclose why (SEC-228). An unauthenticated caller wrote no row (the gate's
      // own SEC-228 posture); a query writes none either way.
      if (error instanceof AdminActionDeniedError) {
        return { ok: false, code: 'NOT_PERMITTED', message: NOT_PERMITTED_MESSAGE };
      }
      throw error;
    }

    const at = deps.now();

    // ---- 2. THE MODE, DERIVED. ----------------------------------------------------------------
    const mode = deriveMode({
      origin: 'ADMIN',
      session: { subjectType: admin.subjectType, role: admin.role },
      factors: { google: admin.factors.google, passkey: admin.factors.passkey },
    });

    // ---- 3. THE CAPABILITY. Deny wins. --------------------------------------------------------
    const snapshot = deps.systemStates();
    if (!can(mode, definition.capability, snapshot.states, snapshot.degraded)) {
      return { ok: false, code: 'NOT_PERMITTED', message: NOT_PERMITTED_MESSAGE };
    }

    // ---- 4. THE PAYLOAD. Strict: unknown keys are REJECTED, not stripped. ----------------------
    const parsed = definition.schema.safeParse(input);
    if (!parsed.success) {
      return {
        ok: false,
        code: 'INVALID_INPUT',
        message: "I couldn't read that — some of what was sent isn't something I understand.",
      };
    }

    // ---- 5. RATE LIMIT. A token-minting oracle must be bounded. --------------------------------
    if ((await deps.checkQueryLimit(admin.sessionId)) === 'DENY') {
      return {
        ok: false,
        code: 'RATE_LIMITED',
        message: "You're going quite fast — give it a moment and try again.",
      };
    }

    // ---- 6. THE READ. No transaction, no ledger row — a preview is not a mutation. -------------
    const context: QueryContext = {
      queryId: definition.id,
      actorId: admin.adminUserId,
      sessionId: admin.sessionId,
      mode,
      at,
      ip: admin.ip,
      userAgent: admin.userAgent,
    };
    const data = await definition.handler(context, parsed.data);
    return { ok: true, data };
  };
}
