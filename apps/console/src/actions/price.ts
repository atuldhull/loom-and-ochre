import 'server-only';

import { money, serializeMoney } from '@repo/core';
import {
  ActionRefusedError,
  ExpectedVersionSchema,
  IdempotencyKeySchema,
  ReasonSchema,
  StaleVersionError,
  type ActionContext,
  type Tx,
} from '@repo/core/actions';
import type { IntentTokenService } from '@repo/core/authz';
import { assertPricePositive, evaluatePriceChange, PriceNotPositiveError } from '@repo/core/pricing';
import {
  insertVariantPrice,
  readVariantPriceForUpdate,
  updateVariantPrice,
} from '@repo/db/repositories/variant-price';
import { z } from 'zod';

import { intentTokenService } from '../server/intent-token';
import { readPriceGuardSwingPercent } from '../server/price-guard-swing';

import { defineAction } from './_kernel/define-action';

/**
 * The intent-token service, behind a seam. Production ALWAYS resolves the real one (Upstash-backed,
 * fail-closed). The seam exists for ONE reason: the token's nonce burn is a Redis command, and the
 * `actions`/`console-db` test projects deliberately run Redis UNCONFIGURED (so the rate limiter
 * exercises its Postgres tier) — against which a fail-closed burn can only ever throw
 * `STORE_UNAVAILABLE`. So a spec that needs a SUCCESSFUL burn injects a service over an in-memory
 * nonce port (CI-safe — no Redis), and the STORE_UNAVAILABLE path is proven with the real service or
 * a throwing port. This binding is never reassigned in production.
 */
let resolveIntentTokenService: () => IntentTokenService = () => intentTokenService;

/** TEST SEAM ONLY. Pass `null` to restore the real, Upstash-backed service. */
export function __setIntentTokenServiceForTests(service: IntentTokenService | null): void {
  resolveIntentTokenService = service === null ? () => intentTokenService : () => service;
}

/**
 * actions/price — `product.updatePrice`, the one guarded write that changes a price (phase 33c;
 * canon §14.6, PRD §24.4.4/5/7, `FR-STUDIO-090`).
 *
 * **A typo cannot sell an ₹84,000 painting for ₹8,400.** The change is token-verified, recomputed
 * server-side under a row lock, re-typed when it looks implausible, stepped-up with a fresh passkey,
 * reasoned, audited in the same transaction, alerted, and permanently undoable. Every one of those
 * is either the kernel's job (session → mode → capability → step-up freshness → reason → strict Zod,
 * `defineAction`) or this handler's; there is no second write path (D4/SM-01).
 *
 * **Deviations from the 33c prompt, done the canon/disk-correct way and flagged in the report:**
 *  - **`emit rich SEC-250 payload`** — the prompt wants the `PRICE_CHANGE` alert row to carry
 *    old→new / % / deltaSentence / device. The EXISTING emitter (`server/alerts.ts`, phase 31b) is
 *    deliberately IDS-ONLY ("what changed is in the AuditLog row the same transaction wrote; phase
 *    33 joins for the rest"). Disk wins: this sets `alert: 'PRICE_CHANGE'` so the kernel writes the
 *    ONE ids-only row (and `audit.undo` inherits it), and 33d/33e compose the rich message by
 *    joining to the `AuditLog` before/after + the `Session` device — exactly as that emitter's own
 *    rationale anticipates. No pipeline is built here.
 *  - **`every refusal writes one denial row` / `REFUSED_FORGED_CONFIRMATION` alert** — the phase-32
 *    kernel writes a denial row only for its OWN pre-transaction refusals (capability, reason, scope,
 *    velocity); a handler-side `ActionRefusedError`/`StaleVersionError` rolls the transaction back and
 *    writes nothing, and the kernel's alert-on-denial carries `outcome: 'DENIED'`, not a payload
 *    outcome. Touching `define-action.ts` to change either is forbidden this sub-phase, so the
 *    handler-side refusals return their typed code with nothing written, and the special forged-token
 *    alert is deferred to the kernel's existing denial alert.
 *  - **`PRICE_REASON_REQUIRED`** — the kernel already refuses a guarded action with an empty reason,
 *    returning its opaque `NOT_PERMITTED`; the distinct copy code is not separately surfaced.
 */

const CURRENCIES = ['INR', 'USD', 'GBP', 'EUR'] as const;

/**
 * Phase 35g.1 §C — the intent token's `oldPriceMinor` BINDING for a FIRST price (no prior row). A
 * fixed sentinel, shared by `previewPriceChange` (mints it) and `updatePrice` (verifies it): a
 * first-price token binds this, an existing-price token binds the live decimal-string price, so
 * neither can ever be spent as the other.
 *
 * It is `'0'`, not `''`, because the token payload validates every `*Minor` as `/^\d+$/` (a `*Minor`
 * that is not digits-only is a forgery) — so the sentinel must itself be a digit string. `'0'` can
 * never collide with a REAL old price: a live price is `> 0` at the DB (`CHECK priceMinor > 0`) and
 * in the domain (`assertPricePositive`). **This is a token IDENTITY, never an arithmetic old price:**
 * the swing guard is fed `oldPrice: null` for a first price (below), never `money(0)`, so there is no
 * divide-by-zero and no "∞% swing" — the null-prior case is explicit.
 */
export const FIRST_PRICE_TOKEN_OLD_MINOR = '0';

const UpdatePriceSchema = z
  .object({
    variantId: z.uuid(),
    currency: z.enum(CURRENCIES),
    // Money on the wire is a DECIMAL STRING of minor units — never `z.number()` (loses precision
    // above 2^53) and never `z.bigint()` (uncallable from a browser). The `^\d+$` regex ALSO refuses
    // a negative outright; the transform hands the handler a `bigint`.
    newPriceMinor: z.string().regex(/^\d+$/, 'minor units, digits only').transform((v) => BigInt(v)),
    retypedPriceMinor: z
      .string()
      .regex(/^\d+$/, 'minor units, digits only')
      .transform((v) => BigInt(v)),
    // Guarded ⇒ `.strict()` must LIST `reason` (the kernel reads it from the raw payload).
    reason: ReasonSchema,
    // Only `previewPriceChange` (33b) can mint one; an implicit save has no token and is impossible.
    intentToken: z.string().min(1),
    // The kernel's own §10.3 contract — `.strict()` would reject the kernel's payload otherwise.
    expectedVersion: ExpectedVersionSchema,
    idempotencyKey: IdempotencyKeySchema,
  })
  // There is no `confirmed`, no `stepUp`, no `mode`, no `role`, no `isAdmin` — a client-supplied flag
  // authorises nothing (SM-03, AC-S5), and an unknown key is a parse failure.
  .strict();

export type UpdatePriceInput = z.input<typeof UpdatePriceSchema>;

type UpdatePriceEntity = {
  readonly variantId: string;
  readonly currency: string;
  /** Decimal-string minor units — the wire never carries a bigint or a number. */
  readonly priceMinor: string;
  readonly version: number;
};

/** Copy in the studio's first-person voice (canon §8) — the owner is authorised, so she sees why. */
const PRICE_CONFIRMATION_INVALID_MESSAGE =
  "That confirmation is no longer good — start the price change again from the current price.";
const PRICE_RETYPE_MISMATCH_MESSAGE =
  "The amount you re-typed doesn't match the new price — type the exact new price to confirm.";
const PRICE_UNCHANGED_MESSAGE =
  'That is the price it is already set to, so there is nothing to change.';

export const updatePrice = defineAction<z.output<typeof UpdatePriceSchema>, UpdatePriceEntity>({
  id: 'product.updatePrice',
  capability: 'price.write',
  guarded: true,
  stepUpClass: 'PRICE',
  reasonRequired: true,
  studio: true,
  undoable: true,
  // The VARIANT is the entity whose price changed; its id is the ledger row's `entityId`, and the
  // undo restores the price on that variant's `VariantPrice` row.
  auditEntity: 'ProductVariant',
  alert: 'PRICE_CHANGE',
  versioned: true,
  schema: UpdatePriceSchema,
  handler: updatePriceHandler,
  applyUndo: applyUpdatePriceUndo,
});

async function updatePriceHandler(
  context: ActionContext,
  tx: Tx,
  input: z.output<typeof UpdatePriceSchema>,
): Promise<{ before: unknown; after: unknown; entity: UpdatePriceEntity; entityId: string }> {
  const newPrice = money(input.newPriceMinor, input.currency);

  // §2.1 step 2 — a zero price is REFUSED, never guarded (a negative never parsed). The domain
  // layer, run here too (AC 9's action-level check).
  try {
    assertPricePositive(newPrice);
  } catch (error) {
    if (error instanceof PriceNotPositiveError) {
      throw new ActionRefusedError('PRICE_NOT_POSITIVE', error.message);
    }
    throw error;
  }

  // §2.1 step 3 — the CURRENT price under a row lock, so the verdict and the version see one
  // snapshot. Phase 35g.1 §C: a `null` here is NOT a refusal — it is the FIRST price for this
  // (variant, currency), created through this SAME guarded flow (`product.create` seeds none). There
  // is no prior price, so `oldPrice` is `null` throughout: the guard has nothing to swing against
  // (handled below, never a divide-by-zero, never a null-as-0 ">∞% swing"), the token binds the
  // first-price sentinel, and the write is an INSERT. Everything else — token, step-up, reason,
  // audit, alert — is identical to a change (SM-01: one guarded write path, no create-shortcut).
  const live = await readVariantPriceForUpdate(tx, input.variantId, input.currency);
  const isFirstPrice = live === null;

  // §2.1 step 3 — verify + BURN the token, bound to exactly what the server read. A stale, forged,
  // expired, replayed or cross-bound token (including one minted for a different old price, which is
  // how a VALUE that moved is caught — and how a first-price token can never be spent on an existing
  // row, or vice versa) collapses to the single opaque `PRICE_CONFIRMATION_INVALID`. The burn is on
  // Redis (outside the tx), so a later rollback still spends the nonce — a refused save costs the
  // token, which is correct: she re-previews.
  const verified = await resolveIntentTokenService().verify(
    input.intentToken,
    {
      actorId: context.actorId,
      variantId: input.variantId,
      currency: input.currency,
      oldPriceMinor: live === null ? FIRST_PRICE_TOKEN_OLD_MINOR : live.priceMinor.toString(),
      newPriceMinor: input.newPriceMinor.toString(),
    },
    context.at,
  );
  if (!verified.ok) {
    throw new ActionRefusedError('PRICE_CONFIRMATION_INVALID', PRICE_CONFIRMATION_INVALID_MESSAGE);
  }

  // §2.1 step 5 — "fresh" is DEFINED: the kernel already proved `now − stepUpAt ≤ TTL` for the
  // guarded PRICE class; this adds `stepUpAt > iat` — she tapped the passkey AFTER the preview that
  // minted this token. A step-up from before the preview cannot authorise the change it precedes.
  const stepUpIso = context.stepUpAt.PRICE;
  const stepUpMs = stepUpIso === undefined ? Number.NaN : Date.parse(stepUpIso);
  if (Number.isNaN(stepUpMs) || stepUpMs <= verified.iat * 1000) {
    throw new ActionRefusedError('PRICE_CONFIRMATION_INVALID', PRICE_CONFIRMATION_INVALID_MESSAGE);
  }

  // §2.1 step 3a — a no-op is refused HERE too (the price may have moved back since the preview): a
  // write that changes nothing must not spend a version, or write a row claiming a price changed.
  // A first price is never a no-op — there is nothing it could equal.
  if (live !== null && live.priceMinor === input.newPriceMinor) {
    throw new ActionRefusedError('PRICE_UNCHANGED', PRICE_UNCHANGED_MESSAGE);
  }

  // The RECOMPUTED verdict decides — never the client's. Same guard, the swing % from the Setting
  // row. For a FIRST price `oldPrice` is `null`: the pure guard (33a) then runs NO swing and NO
  // digit-count check (nothing to compare) and returns a "first price" sentence with
  // `requiresRetype: false` — the null-prior case is explicit, never `old = 0`.
  const swingPercent = await readPriceGuardSwingPercent();
  const verdict = evaluatePriceChange({
    oldPrice: live === null ? null : money(live.priceMinor, input.currency),
    newPrice,
    costFloor: live === null || live.costFloorMinor === null ? null : money(live.costFloorMinor, input.currency),
    swingPercent,
  });

  // §2.1 step 4 — when the recomputed guard trips, the re-typed amount must equal the new price
  // exactly. (When it does not trip — every first price — the client sends `retyped === new` and it
  // is not consulted.)
  if (verdict.requiresRetype && input.retypedPriceMinor !== input.newPriceMinor) {
    throw new ActionRefusedError('PRICE_RETYPE_MISMATCH', PRICE_RETYPE_MISMATCH_MESSAGE);
  }

  // §2.1 step 7 — the write. For an existing price, the OPTIMISTIC update (zero rows ⇒ the price
  // moved under her ⇒ STALE_VERSION, never last-write-wins §24.4.7). For a first price, the INSERT
  // (or revive of a soft-deleted row); a live row appearing under it ⇒ zero rows ⇒ the same honest
  // STALE_VERSION, never a duplicate price row and never a second write path.
  const updated = isFirstPrice
    ? await insertVariantPrice(tx, {
        variantId: input.variantId,
        currency: input.currency,
        newPriceMinor: input.newPriceMinor,
      })
    : await updateVariantPrice(tx, {
        variantId: input.variantId,
        currency: input.currency,
        expectedVersion: input.expectedVersion,
        newPriceMinor: input.newPriceMinor,
      });
  if (updated === null) {
    throw new StaleVersionError({
      current: {
        value: live === null ? null : serializeMoney(money(live.priceMinor, input.currency)),
        version: live?.version ?? 0,
      },
      submitted: { value: serializeMoney(newPrice) },
      changedBy: 'another device',
      changedAt: context.at,
    });
  }

  // The kernel writes the ONE `AuditLog` row (before/after money-serialised by `redactAuditPayload`)
  // and the ONE `PRICE_CHANGE` alert, both in this transaction. If the audit write fails, the price
  // does not change (DM-05). `deltaSentence` rides `afterJson` so 33e need not recompute it. A first
  // price has NO prior, so `before` is `null` (never a fabricated ₹0).
  return {
    before: live === null ? null : money(live.priceMinor, input.currency),
    after: { price: money(updated.priceMinor, input.currency), deltaSentence: verdict.deltaSentence },
    entity: {
      variantId: input.variantId,
      currency: input.currency,
      priceMinor: updated.priceMinor.toString(),
      version: updated.version,
    },
    entityId: input.variantId,
  };
}

/**
 * `product.updatePrice`'s INVERSE — what `audit.undo` (32e) calls to put the price back. It does NOT
 * re-enter `updatePrice` (that would write a second `product.updatePrice` row AND the undo row —
 * phase 32 AC-11 requires EXACTLY TWO rows, the original untouched + one new `undoesAuditId` row).
 * The undo inherits `guarded`/`stepUpClass: 'PRICE'` from the registry entry, so `audit.undo`
 * already demanded a fresh PRICE passkey and a reason before this runs — but it needs NO token and
 * NO retype: there is no client-typed number, the target price is `beforeJson`, server-loaded.
 *
 * EXPLICIT optimistic concurrency, like `product.update`'s undo: read the current version under a
 * lock, write the restore under it — a concurrent edit is `STALE_VERSION`, never a clobber.
 */
async function applyUpdatePriceUndo(
  context: ActionContext,
  tx: Tx,
  entityId: string,
  before: unknown,
): Promise<UpdatePriceEntity> {
  const target = priceFromLedger(before);
  if (target === null) {
    // The ledger row's `beforeJson` was not a `{ minor, currency }` money value — a tampered or
    // pre-money row. Refuse rather than guess a price.
    throw new StaleVersionError({
      current: { value: null, version: 0 },
      submitted: { value: before },
      changedBy: 'somebody',
      changedAt: context.at,
    });
  }
  assertPricePositive(target); // a stored non-positive price cannot be restored (defensive).

  const current = await readVariantPriceForUpdate(tx, entityId, target.currency);
  if (current === null) {
    throw new StaleVersionError({
      current: { value: null, version: 0 },
      submitted: { value: serializeMoney(target) },
      changedBy: 'somebody',
      changedAt: context.at,
    });
  }

  const restored = await updateVariantPrice(tx, {
    variantId: entityId,
    currency: target.currency,
    expectedVersion: current.version,
    newPriceMinor: target.minor,
  });
  if (restored === null) {
    throw new StaleVersionError({
      current: { value: serializeMoney(money(current.priceMinor, target.currency)), version: current.version },
      submitted: { value: serializeMoney(target) },
      changedBy: 'another device',
      changedAt: context.at,
    });
  }

  return {
    variantId: entityId,
    currency: target.currency,
    priceMinor: restored.priceMinor.toString(),
    version: restored.version,
  };
}

/**
 * A `Money` from a ledger `beforeJson`, read DEFENSIVELY — it is the `{ minor, currency }` that
 * `serializeMoney` wrote, but it re-enters as `unknown` from `jsonb` and is treated as hostile:
 * only a digit-string `minor` and a known currency yield a value; anything else is `null`.
 */
function priceFromLedger(value: unknown): ReturnType<typeof money> | null {
  if (value === null || typeof value !== 'object') return null;
  const record = value as { minor?: unknown; currency?: unknown };
  if (typeof record.minor !== 'string' || !/^\d+$/.test(record.minor)) return null;
  if (typeof record.currency !== 'string' || !(CURRENCIES as readonly string[]).includes(record.currency)) {
    return null;
  }
  return money(BigInt(record.minor), record.currency as (typeof CURRENCIES)[number]);
}
