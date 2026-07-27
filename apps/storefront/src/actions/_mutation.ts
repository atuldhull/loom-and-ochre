import 'server-only';

import { DomainError, type WriteEndpoint } from '@repo/core';
import { dbUnpooled } from '@repo/db';
import type { Tx } from '@repo/db/human-codes';
import { auditLog } from '@repo/db/schema';
import type { ZodType } from 'zod';

import { readRequestContext, UNKNOWN_IP } from './_request-context';

/**
 * actions/_mutation — THE FIRST, AND ONLY, WRITE PATH IN THE REPOSITORY (phase 14e §2A).
 *
 * There was no `mutation()` wrapper and no server action anywhere before this file: phase 3
 * deferred the action registry and the capability matrix to PHASE 32, and phases 4–14d added
 * no writes. `enquiry.create` (14f) will be the first mutation to use it.
 *
 * It is the SMALLEST thing that satisfies canon, and it does the four steps in the one order:
 *
 *     authz  ->  validate  ->  transact  ->  audit
 *
 *   - **authz.** DEFAULT DENY. `'public'` is the only capability that exists today, and it is
 *     an authorisation DECISION recorded in the action, not the absence of one: an anonymous
 *     visitor may write to the studio, and the audit row says so in as many words. Anything
 *     that is not exactly `'public'` is refused before the schema is even parsed.
 *   - **validate.** A server action is a PUBLIC HTTP ENDPOINT and the whole payload is FORGED
 *     until Zod says otherwise (_context.md §6.3). The handler receives the PARSED value and
 *     never the raw one, so a client-supplied id, currency, timestamp or IP cannot reach it.
 *     The IP and user-agent come from `headers()` on the server, never from the payload.
 *   - **transact.** ONE transaction, on the unpooled pool (PgBouncer's transaction mode and
 *     row locks do not mix — canon §8).
 *   - **audit.** The `AuditLog` row is written INSIDE that transaction. IF THE AUDIT WRITE
 *     FAILS, THE MUTATION FAILS (_context.md §6.8) — the handler's rows go with it, because
 *     they are in the same transaction and nothing is committed until both succeed. A mutation
 *     that records nothing is refused (`MUTATION_NOT_AUDITED`): "we forgot to audit" must be a
 *     red test, not a silent hole in an append-only ledger.
 *
 * PHASE 32 GENERALISES THIS. It does not replace it. `mutation(spec, handler)` keeps exactly
 * the signature phase 14e §2A specifies, so phase 32 widens `capability` from the literal
 * `'public'` to the real matrix, adds the admin actor/mode plumbing and the action registry,
 * and every call site compiles unchanged. What phase 32 must NOT have to do is undo a second
 * write path — so there is exactly one, and Studio Mode will call the same action the Console
 * calls (D4 / SM-01).
 *
 * NOT HERE, DELIBERATELY: the capability matrix, admin roles, audit modes beyond `STOREFRONT`,
 * `withAudit()`, the action registry, step-up, rate limiting (that is `core/spam`, wired by
 * 14f), revalidation. All phase 32 or 14f.
 */

/** The only capability that exists in this sub-phase (§2A). Phase 32 widens this union. */
export type MutationCapability = 'public';

export type AuditEntry = {
  /** The canon entity name, e.g. `'EnquiryMessage'`. */
  readonly entityType: string;
  /** The row's uuid. Minted by the handler BEFORE the insert, so the audit can name it. */
  readonly entityId: string;
  /** `domain.verb`, e.g. `'enquiry.create'`. Defaults to the action's own name. */
  readonly action?: string | undefined;
  readonly beforeJson?: unknown;
  readonly afterJson?: unknown;
  readonly reason?: string | undefined;
};

export type Ctx = {
  /** The open transaction. EVERY write the handler makes must go through this, or it is not audited. */
  readonly tx: Tx;
  readonly name: string;
  readonly capability: MutationCapability;
  /** An anonymous visitor writing from the storefront. Phase 32 adds OWNER/STAFF. */
  readonly actorType: 'CUSTOMER';
  readonly mode: 'STOREFRONT';
  /** The server clock. A handler must never read its own — the audit row and the row must agree. */
  readonly now: Date;
  /** The trusted-hop IP (see `_request-context.ts`), or `UNKNOWN_IP`. */
  readonly ip: string;
  readonly userAgent: string | null;
  /** Record what happened. At least one entry per mutation, or the mutation is refused. */
  audit(entry: AuditEntry): void;
};

export type MutationSpec<I> = {
  /** `domain.verb` (canon §8). Becomes the `AuditLog.action` unless an entry overrides it. */
  readonly name: string;
  readonly capability: MutationCapability;
  readonly schema: ZodType<I>;
  /**
   * Phase 49B §2.3 — the write's rate-limit endpoint, a REQUIRED descriptor so a public write
   * cannot be shipped without declaring one at the type level. It names the row in `WRITE_LIMITS`
   * this write is guarded by; the actual guard is the `enforce(rateLimit, …)` call in the action
   * body (`scripts/security/rate-limit-coverage.ts` proves the body reaches it, and this field is
   * the thing the lint checks is present). Declarative here — the kernel does not re-enforce it, so
   * that enforcement stays a single, visible call rather than a hidden second one.
   */
  readonly rateLimit: WriteEndpoint;
};

/** The capability is not `'public'`. DEFAULT DENY — the refusal happens before anything else. */
export class CapabilityDeniedError extends DomainError {
  constructor(name: string, capability: string) {
    super('CAPABILITY_DENIED', `${name}: capability '${capability}' is not permitted`);
  }
}

/** The payload failed the schema. It never reached the handler, and nothing was written. */
export class MutationInputInvalidError extends DomainError {
  readonly issues: string;
  constructor(name: string, issues: string) {
    super('MUTATION_INPUT_INVALID', `${name}: the submitted values were not accepted`);
    this.issues = issues;
  }
}

/** The handler wrote something and recorded nothing. Refused, and rolled back (canon §6.8). */
export class MutationNotAuditedError extends DomainError {
  constructor(name: string) {
    super('MUTATION_NOT_AUDITED', `${name}: the mutation recorded no AuditLog entry`);
  }
}

/** A runner for one transaction: `dbUnpooled` in production, an outer `Tx` (savepoint) in tests. */
export type TransactionRunner = {
  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
};

export type MutationDeps = {
  readonly database: TransactionRunner;
  /** Server-side only. Tests inject a fixed context; production reads `headers()`. */
  readonly readContext: () => Promise<{ ip: string; userAgent: string | null }>;
  readonly now: () => Date;
  /**
   * Writes ONE `AuditLog` row inside the caller's transaction. Injectable so a test can force
   * the audit write to fail and prove the handler's row goes with it (§5 AC 2).
   */
  readonly writeAudit: (tx: Tx, row: AuditRow) => Promise<void>;
};

export type AuditRow = {
  readonly at: Date;
  readonly actorType: 'CUSTOMER';
  readonly mode: 'STOREFRONT';
  readonly entityType: string;
  readonly entityId: string;
  readonly action: string;
  readonly beforeJson: unknown;
  readonly afterJson: unknown;
  readonly reason: string | null;
  readonly ip: string;
  readonly userAgent: string | null;
};

const defaultDeps: MutationDeps = {
  database: dbUnpooled,
  readContext: readRequestContext,
  now: () => new Date(),
  writeAudit: async (tx, row) => {
    await tx.insert(auditLog).values({
      at: row.at,
      actorType: row.actorType,
      // An anonymous visitor has no AdminUser and no Customer row: `actorId` is NULL and the
      // IP + user-agent are the only actor evidence there is. No more PII than canon requires.
      actorId: null,
      mode: row.mode,
      entityType: row.entityType,
      entityId: row.entityId,
      action: row.action,
      beforeJson: row.beforeJson ?? null,
      afterJson: row.afterJson ?? null,
      reason: row.reason,
      ip: row.ip,
      userAgent: row.userAgent,
    });
  },
};

/**
 * The factory the repo's `createXRepository(database = db)` convention already uses. Production
 * gets `mutation` below; tests get their own deps (a savepoint runner, a fixed clock, a fixed
 * request context, or an audit writer that throws).
 */
export function createMutation(deps: MutationDeps) {
  return function mutation<I, O>(
    spec: MutationSpec<I>,
    handler: (ctx: Ctx, input: I) => Promise<O>,
  ): (input: unknown) => Promise<O> {
    // DEFAULT DENY, evaluated once when the action is DEFINED as well as on every call below:
    // an action declared with a capability we do not understand must not even exist.
    assertCapability(spec.name, spec.capability);

    return async function runMutation(input: unknown): Promise<O> {
      // 1. AUTHZ. Before validation, before the transaction, before anything is read.
      assertCapability(spec.name, spec.capability);

      // 2. VALIDATE. The payload is forged until this line returns (_context.md §6.3).
      const parsed = spec.schema.safeParse(input);
      if (!parsed.success) {
        // The issues are for the server log and for 14f's field-by-field messages. They are
        // never echoed raw to the visitor, and they never carry the pepper or a secret.
        throw new MutationInputInvalidError(
          spec.name,
          parsed.error.issues
            .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.code}`)
            .join('; '),
        );
      }

      const context = await deps.readContext();
      const now = deps.now();

      // 3. TRANSACT. One transaction; the handler's writes and the audit row share it.
      return deps.database.transaction(async (tx) => {
        const entries: AuditEntry[] = [];
        const ctx: Ctx = {
          tx,
          name: spec.name,
          capability: spec.capability,
          actorType: 'CUSTOMER',
          mode: 'STOREFRONT',
          now,
          ip: context.ip || UNKNOWN_IP,
          userAgent: context.userAgent,
          audit: (entry) => {
            entries.push(entry);
          },
        };

        const result = await handler(ctx, parsed.data);

        // 4. AUDIT — in the SAME transaction. A mutation that recorded nothing is refused.
        if (entries.length === 0) throw new MutationNotAuditedError(spec.name);
        for (const entry of entries) {
          await deps.writeAudit(tx, {
            at: now,
            actorType: 'CUSTOMER',
            mode: 'STOREFRONT',
            entityType: entry.entityType,
            entityId: entry.entityId,
            action: entry.action ?? spec.name,
            beforeJson: entry.beforeJson ?? null,
            // The authorisation decision is part of the RECORD, because DEFAULT DENY is only
            // trustworthy if the ALLOW is written down: "an anonymous visitor was permitted to
            // do this, under this capability" is the fact phase 38 and any incident review need.
            // Phase 32 lifts `authorization` into the registry's own shape.
            afterJson: {
              authorization: {
                capability: spec.capability,
                decision: 'ALLOW',
                actorType: 'CUSTOMER',
                mode: 'STOREFRONT',
              },
              after: entry.afterJson ?? null,
            },
            reason: entry.reason ?? null,
            ip: ctx.ip,
            userAgent: ctx.userAgent,
          });
        }

        return result;
      });
    };
  };
}

function assertCapability(name: string, capability: string): void {
  // Not a `!==` on a literal type by accident: `capability` is widened to `string` here on
  // purpose, so a forged or future value is refused at RUNTIME and not only by the compiler.
  if (capability !== 'public') throw new CapabilityDeniedError(name, capability);
}

/** The production wrapper. `mutation(spec, handler)` — the signature phase 32 generalises. */
export const mutation = createMutation(defaultDeps);
