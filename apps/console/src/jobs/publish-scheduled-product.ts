import 'server-only';

import { evaluatePublishGate, type GateFailure } from '@repo/core';
import type { Tx } from '@repo/core/actions';
import { ANALYTICS_EVENTS, emitAnalyticsEvent } from '@repo/core/analytics';
import type { Executor } from '@repo/db/repositories/alert-event';
import { loadPublishGateInput } from '@repo/db/repositories/publish-gate';
import {
  readScheduleState,
  updateProductStatus,
} from '@repo/db/repositories/product-status';

import { withAudit } from '../actions/_kernel/audit';
import { createAdminAlertWriter } from '../server/alerts';
import { consoleDatabase } from '../server/database';

/**
 * jobs/publish-scheduled-product — the durable, idempotent, KEYED scheduled publish (phase 35d
 * §2.3; FR-ADMIN-009, OPS-006, canon §7.14).
 *
 * **There is no Inngest infrastructure on disk** (`adapters/inngest`, a real `jobs/` runtime —
 * none exist), so this is a PLAIN idempotent function, exactly as `server/alert-dispatch.ts` chose
 * for the same reason. The Inngest wrapper — the `inngest.createFunction` that fires this at
 * `publishedAt` (within 60 s), keyed on **`productId` + `publishedAt`**, with Inngest's own
 * step-level retry and exactly-once keying — is deferred for now. The publish
 * LOGIC, the fire-time re-gate and the idempotency all live here and are fully tested; only the
 * trigger is missing, and it is a thin wrapper. When Inngest lands (phase 27's mechanism, wired
 * here in a later pass), it calls `publishScheduledProduct(key, ...)` unchanged.
 *
 * THE TWO INVARIANTS THAT MATTER (35d §2.3):
 *  1. **Never trust scheduling-time state.** State is loaded FRESHLY and `evaluatePublishGate` is
 *     re-run against it at fire time — there is no stored "gatePassed" flag anywhere. A Product
 *     whose only photograph was deleted an hour ago is caught HERE and never reaches the internet.
 *  2. **Idempotent and keyed.** The key is `productId` + `publishedAt`. A second run finds the
 *     Product no longer `SCHEDULED` (it was published or reverted) and writes nothing new; a run
 *     for a Product that was re-scheduled to a different `publishedAt` does nothing for the stale
 *     key. Postgres is the system of record.
 *
 * FR-ADMIN-009 also says a scheduled publish fires DROP-WAITLIST NOTIFICATIONS. The waitlist and
 * its emails are **phase 41** (and 27). This job emits NOTHING for them — see the one line in the
 * PUBLISHED branch below.
 */

/** The job's key — `productId` + the exact `publishedAt` it was scheduled for. */
export type PublishScheduledProductKey = {
  readonly productId: string;
  readonly publishedAt: Date;
};

/**
 * What one run did. `PUBLISHED` / `BLOCKED` are the two live outcomes; `SKIPPED` is the idempotent
 * no-op (already handled, re-scheduled, missing, or raced) — it writes nothing.
 */
export type PublishScheduledProductOutcome =
  | { readonly result: 'PUBLISHED'; readonly productId: string }
  | { readonly result: 'BLOCKED'; readonly productId: string; readonly failures: readonly GateFailure[] }
  | { readonly result: 'SKIPPED'; readonly reason: string };

/**
 * The seams a spec replaces. Production uses the real, unpooled transaction (canon, for the
 * optimistic guard) and a best-effort post-commit revalidation.
 */
export type PublishScheduledProductDeps = {
  readonly transaction: <T>(run: (tx: Tx) => Promise<T>) => Promise<T>;
  readonly now: () => Date;
  /**
   * POST-COMMIT storefront cache revalidation (the product tag + the sitemap) on a successful
   * publish. Defaults to a no-op with a flag: the real wiring is a call to the storefront's
   * `revalidate-sitemap` route (15c's seam) and `revalidateTag(product)`, which only runs in a
   * Next scope the wrapper owns — the same post-commit seam 35c/35g flagged for the UI layer.
   */
  readonly revalidate: (input: { readonly productId: string; readonly slug: string }) => Promise<void> | void;
};

const DEFAULT_DEPS: PublishScheduledProductDeps = {
  transaction: (run) => consoleDatabase.dbUnpooled.transaction((tx) => run(tx as unknown as Tx)),
  now: () => new Date(),
  revalidate: () => {
    // Flagged: the product tag + sitemap revalidation is wired when the Inngest trigger lands (it
    // needs the Next/route scope the deferred wrapper owns). A stale sitemap is a P3, never a
    // reason to leave a safe, gated Product unpublished.
  },
};

/**
 * Fire the scheduled publish for one key. Idempotent and keyed (see the file header). Returns what
 * it did; never throws for a business outcome (a blocked publish is a normal outcome, not an error).
 */
export async function publishScheduledProduct(
  key: PublishScheduledProductKey,
  overrides: Partial<PublishScheduledProductDeps> = {},
): Promise<PublishScheduledProductOutcome> {
  const deps: PublishScheduledProductDeps = { ...DEFAULT_DEPS, ...overrides };
  const at = deps.now();

  const outcome = await deps.transaction(async (tx) => {
    // 1. FRESH state. The key's `publishedAt` must still be the scheduled instant, and the Product
    //    must still be SCHEDULED — otherwise this is a re-run (idempotent no-op) or a re-schedule.
    const state = await readScheduleState(tx, key.productId);
    if (state === null) return { result: 'SKIPPED', reason: 'MISSING' } as const;
    if (state.status !== 'SCHEDULED') {
      // Already published/reverted by an earlier run of this key (idempotency), or unpublished by
      // hand. Nothing to do, nothing written.
      return { result: 'SKIPPED', reason: `NOT_SCHEDULED:${state.status}` } as const;
    }
    if (state.publishedAt === null || state.publishedAt.getTime() !== key.publishedAt.getTime()) {
      // Re-scheduled to a different instant since this job was enqueued — this key is stale.
      return { result: 'SKIPPED', reason: 'RESCHEDULED' } as const;
    }

    // 2. RE-RUN THE GATE against freshly loaded state. Never a stored flag (35d §2.3 item 1).
    const facts = await loadPublishGateInput(tx, key.productId);
    if (facts === null) return { result: 'SKIPPED', reason: 'MISSING' } as const;
    const failures = evaluatePublishGate(facts.gateInput);

    if (failures.length === 0) {
      // 3. GATE EMPTY → PUBLISHED. Keep the scheduled `publishedAt` (setPublishedAt:false), audited
      //    as a SYSTEM mutation, mode named honestly.
      const updated = await updateProductStatus(tx, {
        id: key.productId,
        expectedVersion: state.version,
        status: 'PUBLISHED',
        setPublishedAt: false,
      });
      if (updated === null) return { result: 'SKIPPED', reason: 'RACED' } as const;

      await withAudit(tx, {
        at,
        actorType: 'SYSTEM',
        actorId: null,
        mode: 'SYSTEM',
        entityType: 'Product',
        entityId: key.productId,
        action: 'product.publishScheduled',
        beforeJson: { status: 'SCHEDULED' },
        afterJson: { status: 'PUBLISHED', publishedAt: state.publishedAt.toISOString() },
        reason: 'Scheduled publish fired and the gate passed.',
      });

      // Drop-waitlist notifications (FR-ADMIN-009) are PHASE 41 (and 27) — emit NOTHING here.
      return { result: 'PUBLISHED', productId: key.productId, slug: state.slug } as const;
    }

    // 4. GATE NOT EMPTY → back to DRAFT, audited with the failures, and an `AlertEvent` so Aarti
    //    finds out — all in THIS transaction, so a rolled-back revert never leaves a false alert.
    const reverted = await updateProductStatus(tx, {
      id: key.productId,
      expectedVersion: state.version,
      status: 'DRAFT',
      setPublishedAt: false,
    });
    if (reverted === null) return { result: 'SKIPPED', reason: 'RACED' } as const;

    await withAudit(tx, {
      at,
      actorType: 'SYSTEM',
      actorId: null,
      mode: 'SYSTEM',
      entityType: 'Product',
      entityId: key.productId,
      action: 'product.publishScheduled',
      beforeJson: { status: 'SCHEDULED' },
      afterJson: { status: 'DRAFT', blocked: true, failures },
      reason: 'Scheduled publish fired but the gate refused; returned to draft.',
    });

    // The owner alert, through the ONE phase-33 console writer (`server/alerts.ts`) — reused, not a
    // second write path — bound to THIS transaction's executor so it is atomic with the revert. The
    // borrowed `PAYOUT_DRIFT` type and the canon gap are documented on `writeScheduledPublishBlocked`.
    // The `tx` cast bridges the kernel's execute-only `Tx` to the writer's drizzle `Executor`; at
    // runtime it is the real `dbUnpooled` transaction, which carries every method.
    await createAdminAlertWriter(tx as unknown as Executor).writeScheduledPublishBlocked({
      productId: key.productId,
      failureCount: failures.length,
      failureCodes: failures.map((f) => f.code),
    });

    return { result: 'BLOCKED', productId: key.productId, failures } as const;
  });

  // POST-COMMIT side effects. Analytics is the no-op sink until phase 48 (server-side only, no
  // admin script). Revalidation happens only on a real publish.
  if (outcome.result === 'PUBLISHED') {
    await deps.revalidate({ productId: outcome.productId, slug: outcome.slug });
    emitAnalyticsEvent(ANALYTICS_EVENTS.PRODUCT_PUBLISHED, { productId: outcome.productId });
    return { result: 'PUBLISHED', productId: outcome.productId };
  }
  if (outcome.result === 'BLOCKED') {
    emitAnalyticsEvent(ANALYTICS_EVENTS.PRODUCT_PUBLISH_BLOCKED, {
      productId: outcome.productId,
      failureCount: outcome.failures.length,
    });
    return { result: 'BLOCKED', productId: outcome.productId, failures: outcome.failures };
  }
  return outcome;
}
