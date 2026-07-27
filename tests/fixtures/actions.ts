import { newId } from '@repo/core';
import { ExpectedVersionSchema, IdempotencyKeySchema, ReasonSchema } from '@repo/core/actions';
import { z } from 'zod';

import { createAdminGuard } from '../../apps/console/src/actions/_guard';
import { defineAction } from '../../apps/console/src/actions/_kernel/define-action';

/**
 * Two throwaway actions, registered ONLY in tests (phase 32c §6).
 *
 * **They exist to prove two things the real registry cannot yet prove:**
 *
 * - `debug.noop` proves AC 1 — the adversarial suite picks up a newly registered action **with no
 *   test edit**. It is registered here and nowhere else, and `tests/actions/registry-adversarial`
 *   contains no list of action ids at all.
 * - `debug.guarded` proves AC 5 — **step-up is PER CLASS** (`SEC-ADM-07`). No REAL action
 *   registered in 32c carries a `stepUpClass` (`product.update` is an everyday text edit), and the
 *   assertion that a fresh `PRICE` step-up does NOT satisfy a `DELETION` action has to be made
 *   before the first guarded action exists, not after. 32d re-proves it over the real ones.
 *
 * **Neither writes to a business table.** Their handlers mint a uuid and return; the only row
 * either produces is its `AuditLog` row, which is exactly the surface the suite measures.
 *
 * The gate is the REAL `createAdminGuard`, with one override: `denialFloorMs: 0`. `SEC-237`'s
 * 400 ms floor is a production property proven by its own spec; paying it ten thousand times in
 * an adversarial loop would make the suite a test nobody runs.
 */

const fastGate = createAdminGuard({ denialFloorMs: 0 });

const NoopSchema = z
  .object({
    expectedVersion: ExpectedVersionSchema,
    idempotencyKey: IdempotencyKeySchema,
  })
  .strict();

const GuardedSchema = z
  .object({
    idempotencyKey: IdempotencyKeySchema,
    reason: ReasonSchema,
  })
  .strict();

/** Unguarded, versioned, `catalogue.write` — the plainest possible registered action. */
export const debugNoop = defineAction<z.infer<typeof NoopSchema>, { readonly noop: true }>(
  {
    id: 'debug.noop',
    capability: 'catalogue.write',
    guarded: false,
    reasonRequired: false,
    studio: true,
    undoable: true,
    auditEntity: 'Product',
    versioned: true,
    schema: NoopSchema,
    handler: (_context, _tx, _input) =>
      Promise.resolve({
        before: null,
        after: { noop: true },
        entity: { noop: true } as const,
        entityId: newId(),
      }),
  },
  { assertAdminAction: fastGate },
);

/**
 * `guarded: true`, `stepUpClass: 'PRICE'`, `reasonRequired: true`.
 *
 * **`guarded` and `stepUpClass` are set independently on purpose** — they are two columns in
 * §24.2.3 and this fixture is the only place in the tree today where both are on, so the kernel's
 * refusal to derive one from the other is exercised rather than assumed.
 */
export const debugGuarded = defineAction<z.infer<typeof GuardedSchema>, { readonly guarded: true }>(
  {
    id: 'debug.guarded',
    capability: 'catalogue.write',
    guarded: true,
    stepUpClass: 'PRICE',
    reasonRequired: true,
    studio: false,
    undoable: false,
    auditEntity: 'Product',
    versioned: false,
    schema: GuardedSchema,
    handler: (_context, _tx, _input) =>
      Promise.resolve({
        before: null,
        after: { guarded: true },
        entity: { guarded: true } as const,
        entityId: newId(),
      }),
  },
  { assertAdminAction: fastGate },
);

/**
 * A `stepUpClass: 'DELETION'` action, registered only so AC 5's per-class assertion has something
 * to make its point ON: a session holding a FRESH `PRICE` step-up and a STALE `DELETION` one must
 * be allowed the `PRICE` action and DENIED this one, in the same call pair.
 */
export const debugDeletion = defineAction<z.infer<typeof GuardedSchema>, { readonly guarded: true }>(
  {
    id: 'debug.deletion',
    capability: 'catalogue.write',
    guarded: true,
    stepUpClass: 'DELETION',
    reasonRequired: true,
    studio: false,
    undoable: false,
    auditEntity: 'Product',
    versioned: false,
    schema: GuardedSchema,
    handler: (_context, _tx, _input) =>
      Promise.resolve({
        before: null,
        after: { guarded: true },
        entity: { guarded: true } as const,
        entityId: newId(),
      }),
  },
  { assertAdminAction: fastGate },
);
