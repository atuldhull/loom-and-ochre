import 'server-only';

import { money, evaluatePublishGate, pdpPath, type GateFailure } from '@repo/core';
import {
  ActionRefusedError,
  ExpectedVersionSchema,
  IdempotencyKeySchema,
  PublishGateFailedError,
  ReasonSchema,
  StaleVersionError,
  type ActionContext,
  type Tx,
} from '@repo/core/actions';
import { ANALYTICS_EVENTS, emitAnalyticsEvent } from '@repo/core/analytics';
import {
  assertPricePositive,
  evaluatePriceChange,
  PriceNotPositiveError,
  type PriceGuardVerdict,
} from '@repo/core/pricing';
import { RESTORED_PRODUCT_STATUS, productDeletionRefusal } from '@repo/core/soft-delete';
import { findLatestForEntity } from '@repo/db/repositories/audit';
import { readVariantPrice } from '@repo/db/repositories/variant-price';
import {
  cascadeSoftDeleteProduct,
  findLatestDeleteCascade,
  readProductDeleteFacts,
  readProductSlug,
  restoreProductCascade,
  type ProductCascadeSet,
} from '@repo/db/repositories/product-delete';
import {
  findProductText,
  updateProductText,
  type ProductText,
  type ProductTextPatch,
} from '@repo/db/repositories/product-write';
import {
  hasAttributePatch,
  readProductAttributes,
  updateProductAttributes,
  type ProductAttributes,
  type ProductAttributesPatch,
} from '@repo/db/repositories/product-attributes';
import {
  hasToySafetyPatch,
  readProductToySafety,
  upsertProductToySafety,
  type ToySafetyPatch,
  type ToySafetyRow,
} from '@repo/db/repositories/product-toy-safety';
// Phase 35g.1 §A/§B — the ONE tag-assignment write path and the default-variant shipping writer.
// `product.update` extends its schema + handler to reach both, in the SAME transaction as the text
// write; it registers NO new action and forks neither path.
import {
  readAssignedHandSetTags,
  syncProductTags,
  type TagKey,
} from '@repo/db/repositories/product-tags';
import {
  hasVariantShippingPatch,
  readDefaultVariantShipping,
  updateDefaultVariantShipping,
  type DimensionsMm,
  type VariantShipping,
  type VariantShippingPatch,
} from '@repo/db/repositories/product-variant';
import {
  createProductGraph,
  type CreatableAvailabilityType,
  type CreatedProduct,
} from '@repo/db/repositories/product-create';
import { loadPublishGateInput } from '@repo/db/repositories/publish-gate';
import {
  readProductStatus,
  scheduleProduct,
  updateProductStatus,
} from '@repo/db/repositories/product-status';
import {
  isSlugTaken,
  readProductForSlugChange,
  suggestFreeSlug,
  updateProductSlug,
} from '@repo/db/repositories/product-slug';
// Phase 35d — the ONE `Redirect` write path (phase 15d). `product.updateSlug` calls it on its own
// transaction; it plans with `planRedirect`, COLLAPSES chains, refuses loops/self/sold Pieces and
// writes its own AuditLog row. This action writes NO `Redirect` row itself and re-implements none
// of that — the named errors below are surfaced, never re-derived.
import {
  createRedirect,
  RedirectExistsError,
  RedirectLoopError,
  RedirectSelfError,
  RedirectSoldPieceError,
} from '@repo/db/repositories/redirect';
import { z } from 'zod';

import { generateNonce } from '../server/crypto';
import { consoleDatabase } from '../server/database';
import { intentTokenService } from '../server/intent-token';
import { readPriceGuardSwingPercent } from '../server/price-guard-swing';

import { withAudit } from './_kernel/audit';
import { defineAction } from './_kernel/define-action';
import { defineQuery, type QueryContext } from './_kernel/define-query';

// `piece.softDelete` (32d §2.4) and `audit.undo` (32e §2.4) live in their own modules. Importing
// them here for their registration side effect is what makes the adversarial suite pick them up:
// the suite imports THIS module and iterates `listActions()`, and it is forbidden to edit. Two
// imports, no test change. (`audit.undo` reaches BACK into this module's `product.update` at call
// time via `getAction(...).applyUndo` — a runtime registry lookup, not an import cycle.)
import './piece';
// The named import ALSO runs `./price`'s registration side effect (module load), so `product.
// updatePrice` is still picked up by the adversarial suite; the constant is phase 35g.1 §C's shared
// first-price token binding — `previewPriceChange` mints with it, `product.updatePrice` verifies it.
import { FIRST_PRICE_TOKEN_OLD_MINOR } from './price';
import './audit';
// Phase 33f — the kill switch registers here too, so `listActions()` (and the adversarial suite)
// cover `admin.lockStudio`/`admin.unlockStudio` the moment this module loads.
import './admin';

/**
 * actions/product — the Console's catalogue write path (phase 32c §2.2).
 *
 * **ONE action is registered in this sub-phase, and that is the whole point.**
 * `product.softDelete`, `product.restore`, `piece.softDelete` and `audit.undo` arrive in 32d/32e
 * and must be picked up by the adversarial suite **with no test edit** — that is the registry's
 * reason to exist, and it is 32d/32e's exit gate.
 *
 * > **THE ACTION IS `product.update`, NOT `product.updateText`.**
 * > `docs/prd/05-pages-admin-and-dashboard.md` §10.3.1 is the contract, and phases 35, 45 and 46
 * > all import `product.update`. §24.2.3 prints `product.updateText`; per §24.2.3's own header
 * > (*"where the two disagree, 05 §10.3 wins and this table is a defect"*) that table is the
 * > defect. Flagged in the phase report.
 */

/**
 * `product.update` — the TEXT of a Product.
 *
 * **Not price** (phase 33, and price lives on `VariantPrice` — DM-12), **not status**, **not
 * stock**, **not availability**. Each of those has its own guard, its own step-up class and its
 * own alert; a text-edit action that could reach them would be a price change with no swing
 * guard, no typed re-entry and no owner alert.
 *
 * `.strict()` is load-bearing, not tidiness: `{"isAdmin":true,"mode":"OWNER_CONSOLE",
 * "role":"OWNER","confirmed":true,"stepUp":true}` must be REJECTED, not silently stripped
 * (`AC-S5`). `confirmed` in particular is a UI affordance and is never a payload field.
 */
/**
 * The transaction the status actions run in, behind a TEST SEAM. Production ALWAYS uses the real
 * `dbUnpooled` transaction (canon, for `FOR UPDATE`). The seam exists for ONE reason: proving
 * canon §6 rule 8 / DM-05 — *if the audit write fails, the mutation fails* — for `product.publish`.
 * A spec injects a transaction whose `tx.execute` throws on the `INSERT INTO "AuditLog"` statement,
 * so the status UPDATE has already happened inside the transaction when the ledger write is
 * refused; the whole thing must then roll back and leave the Product DRAFT. Never reassigned in
 * production; reset to `null` by the spec's `afterEach`.
 */
type ActionTransaction = <T>(run: (tx: Tx) => Promise<T>) => Promise<T>;

let transactionOverride: ActionTransaction | null = null;

/** TEST SEAM ONLY. Pass `null` to restore the real, unpooled transaction. */
export function __setActionTransactionForTests(fn: ActionTransaction | null): void {
  transactionOverride = fn;
}

const actionTransaction: ActionTransaction = (run) =>
  (transactionOverride ?? ((r) => consoleDatabase.dbUnpooled.transaction((tx) => r(tx))))(run);

const UpdateProductSchema = z
  .object({
    productId: z.uuid(),
    /** `FR-ADMIN-035`: REQUIRED. A missing one is a validation failure, never an overwrite. */
    expectedVersion: ExpectedVersionSchema,
    /** 05 §10.3: every action, without exception. */
    idempotencyKey: IdempotencyKeySchema,
    title: z.string().trim().min(1).max(200).optional(),
    subtitle: z.string().trim().max(300).nullable().optional(),
    descriptionHtml: z.string().max(20_000).nullable().optional(),
    storyHtml: z.string().max(20_000).nullable().optional(),
    materialsDeclaration: z.string().trim().min(1).max(2_000).optional(),
    // The five NON-text customs fields (the sixth, `materialsDeclaration`, is above). 35a relaxed
    // these to NULL-able; the 35c publish gate makes them mandatory before PUBLISH (ADM-058).
    hsCode: z.string().trim().min(1).max(20).nullable().optional(),
    countryOfOrigin: z.string().trim().length(2).nullable().optional(),
    isHandmadeDeclaration: z.boolean().nullable().optional(),
    netWeightGrams: z.number().int().positive().nullable().optional(),
    // Money on the wire is a DECIMAL STRING of minor units, never a float/`bigint` (canon §6 rule 1).
    customsValueUsdMinor: z
      .string()
      .regex(/^\d+$/, 'minor units, digits only')
      .nullable()
      .optional(),
    // SEO and the leaf Category (a NON-DRAFT slug is 35d's `product.updateSlug`, deliberately absent).
    seoTitle: z.string().trim().max(200).nullable().optional(),
    seoDescription: z.string().trim().max(400).nullable().optional(),
    categoryId: z.uuid().optional(),
    // Phase 35g.1 §A — the CLOSED-vocabulary Tag assignment (ADM-060.4). An array of `type:value`
    // keys; each is validated against the live, non-derived `Tag` table SERVER-SIDE (an unknown key,
    // an unknown type, or a derived type is refused — no free-text tag creation). The publish COUNTS
    // (colour-family 1–3, size-class exactly 1) are the GATE's job at publish, NOT here: a DRAFT is
    // built up incrementally, so `product.update` accepts ANY valid subset (including the empty set).
    // Shape only here; the vocabulary check needs the DB and lives in `syncProductTags`.
    tags: z
      .array(z.string().trim().regex(/^[a-z][a-z-]*:[a-z0-9][a-z0-9-]*$/, 'a type:value tag key'))
      .max(64)
      .optional(),
    // Phase 35g.1 §B — the default variant's SHIPPING fields (gate condition 8, ADM-060.8). Both are
    // NOT NULL on the row and seeded at 0 ("not recorded"); this raises them to real, positive
    // figures. Availability (quantity/capacity/leadTime/releaseDate/restockPolicy) stays phase 36 —
    // deliberately absent, so a forged one is rejected by `.strict()`.
    weightGrams: z.number().int().positive().optional(),
    dimensionsMm: z
      .object({
        w: z.number().int().positive(),
        h: z.number().int().positive(),
        d: z.number().int().positive(),
      })
      .strict()
      .optional(),
    // The toy-safety fields (35a's 1:1 ProductToySafety table). UPSERTED for a toys leaf; the DB
    // CHECKs (35a) still guard every value. `availabilityType`, price, quantity, capacity, lead time
    // and releaseDate are DELIBERATELY ABSENT — a forged one is rejected by `.strict()`.
    ageSuitabilityMonths: z.number().int().min(0).max(300).nullable().optional(),
    hasLoosePartsDeclaration: z.boolean().optional(),
    fillMaterial: z
      .enum(['POLYESTER_FILL', 'WOOL_FILL', 'COTTON_FILL', 'NONE'])
      .nullable()
      .optional(),
    eyeType: z.enum(['EMBROIDERED', 'SAFETY_PLASTIC', 'NONE']).nullable().optional(),
    notUnder3DeclinedReason: z.string().trim().max(500).nullable().optional(),
    certificationDecision: z
      .enum(['CERTIFIED', 'NOT_CERTIFIED_INDIA_ONLY'])
      .nullable()
      .optional(),
    certificateReference: z.string().trim().max(200).nullable().optional(),
    decisionReason: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

export type UpdateProductInput = z.infer<typeof UpdateProductSchema>;

/**
 * The `PRODUCT.UPDATE` FLAGS, in the order §24.2.3 prints its columns.
 *
 * | capability | guarded | stepUpClass | reasonRequired | studio | undoable | versioned | alert |
 * |---|---|---|---|---|---|---|---|
 * | `catalogue.write` | no | — | no | yes | yes | yes | — |
 *
 * `guarded: false` and no `stepUpClass`: editing the words under a photograph is the everyday
 * act of running the shop, and a passkey prompt on every typo would train the owner to tap
 * through the prompts that matter. `undoable: true` because text is exactly what an undo can put
 * back — and 32e's `applyUndo` (below) is the inverse the undo engine calls to do it.
 */
export const updateProduct = defineAction<UpdateProductInput, ProductText>({
  id: 'product.update',
  capability: 'catalogue.write',
  guarded: false,
  reasonRequired: false,
  studio: true,
  undoable: true,
  auditEntity: 'Product',
  versioned: true,
  schema: UpdateProductSchema,
  handler: updateProductHandler,
  applyUndo: applyUpdateProductUndo,
});

/**
 * Read → write under the version → refuse if nothing matched.
 *
 * The handler NEVER opens a transaction, commits or rolls back: the kernel owns all three, so the
 * `"Product"` row and its `AuditLog` row are written together or not at all (canon §6 rule 8).
 */
async function updateProductHandler(
  context: ActionContext,
  tx: Tx,
  input: UpdateProductInput,
): Promise<{ before: unknown; after: unknown; entity: ProductText; entityId: string }> {
  const before = await findProductText(tx, input.productId);
  if (before === null) {
    // A Product that does not exist and a Product that is soft-deleted answer the same way, and
    // both answer the way an out-of-scope record does: `STALE_VERSION` with nothing to show would
    // be a lie, so this is the kernel's generic refusal instead. Nothing here confirms whether a
    // row with that id has ever existed (`SEC-229`, no IDOR oracle).
    throw new StaleVersionError({
      current: { value: null, version: 0 },
      submitted: { value: patchOf(input) },
      changedBy: 'somebody',
      changedAt: context.at,
    });
  }

  // The attribute, toy-safety, hand-set-tag and default-variant rows AS THEY STAND, for the ledger's
  // `beforeJson` (and the undo). The two derived tags are the system's and are deliberately excluded.
  const beforeAttributes = await readProductAttributes(tx, input.productId);
  const beforeToySafety = await readProductToySafety(tx, input.productId);
  const beforeTags = await readAssignedHandSetTags(tx, input.productId);
  const beforeVariant = await readDefaultVariantShipping(tx, input.productId);

  const updated = await updateProductText(tx, {
    id: input.productId,
    expectedVersion: input.expectedVersion,
    patch: patchOf(input),
  });

  if (updated === null) {
    // ZERO ROWS ⇒ REFUSE. Never last-write-wins, never a silent overwrite (`FR-ADMIN-035`,
    // SM-12). Re-read the row as it is NOW and the newest ledger row for it, so §24.3.13's
    // dialog can say what is on the site, what was typed, who changed it and when — without a
    // second round-trip and without the UI guessing.
    const current = await findProductText(tx, input.productId);
    const attribution = await findLatestForEntity(tx, {
      entityType: 'Product',
      entityId: input.productId,
    });

    throw new StaleVersionError({
      current: {
        value: current === null ? null : patchOf(current),
        version: current?.version ?? 0,
      },
      submitted: { value: patchOf(input) },
      // The DEVICE, from the ledger's own `userAgent` column, because "who" on a single-owner
      // shop is always Aarti and "which of my phones" is the useful half. `'another device'`
      // when the ledger has nothing to say — never an invented name.
      changedBy: attribution?.userAgent ?? 'another device',
      changedAt: attribution?.at ?? context.at,
    });
  }

  // `updateProductText` claimed the version once and locked the row; the two writes below set the
  // remaining columns on THAT locked row in the SAME transaction (no second version bump). Each is
  // skipped when its half of the payload is empty (autosave sends only what changed).
  const attributePatch = attributePatchOf(input);
  const afterAttributes = hasAttributePatch(attributePatch)
    ? await updateProductAttributes(tx, { id: input.productId, patch: attributePatch })
    : beforeAttributes;

  // For a toys leaf this UPSERTS the ProductToySafety row and stamps the OQ-15 decider (35a table).
  const toySafetyPatch = toySafetyPatchOf(input);
  const afterToySafety = hasToySafetyPatch(toySafetyPatch)
    ? await upsertProductToySafety(tx, {
        productId: input.productId,
        patch: toySafetyPatch,
        decidedByAdminUserId: context.actorId,
        at: context.at,
      })
    : beforeToySafety;

  // Phase 35g.1 §B — the default variant's shipping fields, on THAT locked row in the same tx.
  const variantPatch = variantShippingPatchOf(input);
  const afterVariant = hasVariantShippingPatch(variantPatch)
    ? await updateDefaultVariantShipping(tx, { productId: input.productId, patch: variantPatch })
    : beforeVariant;

  // Phase 35g.1 §A — the closed-vocabulary tag assignment, through the ONE tag write path. An
  // unknown / derived / unknown-type key refuses the WHOLE edit (the tx rolls back, nothing written
  // — no half-tagged Product). `undefined` ⇒ the autosave did not touch tags; leave them alone.
  let afterTags: readonly TagKey[] = beforeTags;
  if (input.tags !== undefined) {
    const keys = input.tags.map(parseTagKey);
    const synced = await syncProductTags(tx, input.productId, keys);
    if (!synced.ok) {
      throw new ActionRefusedError(
        'UNKNOWN_TAG',
        `\`${synced.unknownKey}\` is not a tag you can choose here — pick from the list.`,
      );
    }
    afterTags = await readAssignedHandSetTags(tx, input.productId);
  }

  return {
    before: snapshotOf(patchOf(before), beforeAttributes, beforeToySafety, beforeTags, beforeVariant),
    after: snapshotOf(patchOf(updated), afterAttributes, afterToySafety, afterTags, afterVariant),
    entity: updated,
    entityId: updated.id,
  };
}

/** Split a validated `type:value` tag key on its FIRST colon (types carry hyphens, so do slugs). */
function parseTagKey(key: string): TagKey {
  const colon = key.indexOf(':');
  return { type: key.slice(0, colon), slug: key.slice(colon + 1) };
}

/** The default-variant shipping half of an update payload, as a repository patch (defined keys only). */
function variantShippingPatchOf(input: UpdateProductInput): VariantShippingPatch {
  const patch: { weightGrams?: number; dimensionsMm?: DimensionsMm } = {};
  if (input.weightGrams !== undefined) patch.weightGrams = input.weightGrams;
  if (input.dimensionsMm !== undefined) patch.dimensionsMm = input.dimensionsMm;
  return patch;
}

/** The customs/SEO/category half of an update payload, as a repository patch (defined keys only). */
function attributePatchOf(input: UpdateProductInput): ProductAttributesPatch {
  const patch: {
    hsCode?: string | null;
    countryOfOrigin?: string | null;
    isHandmadeDeclaration?: boolean | null;
    netWeightGrams?: number | null;
    customsValueUsdMinor?: string | null;
    seoTitle?: string | null;
    seoDescription?: string | null;
    categoryId?: string;
  } = {};
  if (input.hsCode !== undefined) patch.hsCode = input.hsCode;
  if (input.countryOfOrigin !== undefined) patch.countryOfOrigin = input.countryOfOrigin;
  if (input.isHandmadeDeclaration !== undefined) {
    patch.isHandmadeDeclaration = input.isHandmadeDeclaration;
  }
  if (input.netWeightGrams !== undefined) patch.netWeightGrams = input.netWeightGrams;
  if (input.customsValueUsdMinor !== undefined) {
    patch.customsValueUsdMinor = input.customsValueUsdMinor;
  }
  if (input.seoTitle !== undefined) patch.seoTitle = input.seoTitle;
  if (input.seoDescription !== undefined) patch.seoDescription = input.seoDescription;
  if (input.categoryId !== undefined) patch.categoryId = input.categoryId;
  return patch;
}

/** The toy-safety half of an update payload, as a repository patch (defined keys only). */
function toySafetyPatchOf(input: UpdateProductInput): ToySafetyPatch {
  const patch: {
    ageSuitabilityMonths?: number | null;
    hasLoosePartsDeclaration?: boolean;
    fillMaterial?: string | null;
    eyeType?: string | null;
    notUnder3DeclinedReason?: string | null;
    certificationDecision?: string | null;
    certificateReference?: string | null;
    decisionReason?: string | null;
  } = {};
  if (input.ageSuitabilityMonths !== undefined) patch.ageSuitabilityMonths = input.ageSuitabilityMonths;
  if (input.hasLoosePartsDeclaration !== undefined) {
    patch.hasLoosePartsDeclaration = input.hasLoosePartsDeclaration;
  }
  if (input.fillMaterial !== undefined) patch.fillMaterial = input.fillMaterial;
  if (input.eyeType !== undefined) patch.eyeType = input.eyeType;
  if (input.notUnder3DeclinedReason !== undefined) {
    patch.notUnder3DeclinedReason = input.notUnder3DeclinedReason;
  }
  if (input.certificationDecision !== undefined) {
    patch.certificationDecision = input.certificationDecision;
  }
  if (input.certificateReference !== undefined) {
    patch.certificateReference = input.certificateReference;
  }
  if (input.decisionReason !== undefined) patch.decisionReason = input.decisionReason;
  return patch;
}

/**
 * The JSON-safe ledger snapshot: the five text fields, the attribute and toy-safety rows, the
 * hand-set Tag set (`type:value`) and the default variant's shipping. Everything `product.update`
 * can change is here, so the ledger row is honest and the undo (below) can put each half back.
 */
function snapshotOf(
  text: ProductTextPatch,
  attributes: ProductAttributes | null,
  toySafety: ToySafetyRow | null,
  tags: readonly TagKey[],
  variant: VariantShipping | null,
): Record<string, unknown> {
  return {
    ...text,
    attributes,
    toySafety,
    tags: tags.map((t) => ({ type: t.type, slug: t.slug })),
    variant:
      variant === null
        ? null
        : { weightGrams: variant.weightGrams, dimensionsMm: variant.dimensionsMm },
  };
}

/**
 * `product.update`'s INVERSE — what phase 32e's `audit.undo` calls to put the text back
 * (registry `applyUndo`). `before` is the undone row's `beforeJson`: the five text fields as they
 * stood before that edit.
 *
 * **The concurrency choice is EXPLICIT and it is optimistic** (`FR-ADMIN-035`, never last-write-
 * wins). The undo has no `expectedVersion` to carry — the caller named an `auditId`, not a product
 * version — so it reads the row as it is NOW, inside the kernel's transaction, and writes the
 * restore under THAT version. A concurrent edit that lands between the read and the write moves the
 * version, the guarded `UPDATE` matches zero rows, and the undo is refused `STALE_VERSION` rather
 * than silently clobbering the newer edit. That same version gate is what makes a double-undo safe:
 * the first undo bumps the version, so a racing second undo of the same row writes nothing.
 *
 * The restore is AUDITED — the kernel writes the ONE undo row (`undoesAuditId` set) around this —
 * so this function performs only the mutation and never opens its own transaction (canon §6 rule 8).
 */
async function applyUpdateProductUndo(
  context: ActionContext,
  tx: Tx,
  entityId: string,
  before: unknown,
): Promise<ProductText> {
  const patch = beforeAsPatch(before);

  const current = await findProductText(tx, entityId);
  if (current === null) {
    // The Product was soft-deleted (or never existed) since the edit we're undoing — there is no
    // live row to put the text back onto, and an undo must not resurrect a deleted one (that is
    // `product.restore`'s job, and it is deliberately not undoable). Refuse honestly; no oracle.
    throw new StaleVersionError({
      current: { value: null, version: 0 },
      submitted: { value: patch },
      changedBy: 'somebody',
      changedAt: context.at,
    });
  }

  const restored = await updateProductText(tx, {
    id: entityId,
    expectedVersion: current.version,
    patch,
  });
  if (restored === null) {
    // Raced with a concurrent edit between the read above and this write — the version moved. The
    // undo yields to the newer change (§24.3.13); §5's dialog can say what is on the site now.
    throw new StaleVersionError({
      current: { value: patchOf(current), version: current.version },
      submitted: { value: patch },
      changedBy: 'another device',
      changedAt: context.at,
    });
  }

  // Restore the Product-row attributes (customs / SEO / category) recorded in the edit's snapshot —
  // the same locked row, no second version bump. `updateProductText` above already claimed it.
  const attributePatch = attributePatchFromSnapshot(before);
  if (attributePatch !== null && hasAttributePatch(attributePatch)) {
    await updateProductAttributes(tx, { id: entityId, patch: attributePatch });
  }

  // Restore the toy-safety FIELDS when the edit's snapshot recorded a prior row. NOTE [flagged]:
  // an undo does not DELETE a ProductToySafety row the edit CREATED (there was no prior row to put
  // back) — the 1:1 row is left with its written values; a full row-removal undo is a later phase.
  const toyPatch = toySafetyPatchFromSnapshot(before);
  if (toyPatch !== null) {
    await upsertProductToySafety(tx, {
      productId: entityId,
      patch: toyPatch,
      decidedByAdminUserId: context.actorId,
      at: context.at,
    });
  }

  // Restore the default variant's shipping (phase 35g.1 §B) recorded in the edit's snapshot — the
  // same optimistic story as the fields above: the edit's `beforeJson.variant` is server-loaded, so
  // there is no client-typed number to trust. Absent ⇒ the edit did not carry a variant snapshot.
  const variantPatch = variantPatchFromSnapshot(before);
  if (variantPatch !== null && hasVariantShippingPatch(variantPatch)) {
    await updateDefaultVariantShipping(tx, { productId: entityId, patch: variantPatch });
  }

  // Restore the hand-set Tag set (phase 35g.1 §A) through the ONE tag write path. The snapshot's
  // keys are keys this action itself wrote, but they re-enter as hostile jsonb — `tagsFromSnapshot`
  // keeps only well-formed `{type, slug}` pairs; `syncProductTags` then re-validates every one
  // against the live vocabulary. A key withdrawn from the vocabulary since the edit refuses the undo
  // (nothing written), rather than resurrecting a dead tag.
  const tagsToRestore = tagsFromSnapshot(before);
  if (tagsToRestore !== null) {
    const synced = await syncProductTags(tx, entityId, tagsToRestore);
    if (!synced.ok) {
      throw new StaleVersionError({
        current: { value: null, version: 0 },
        submitted: { value: { tags: tagsToRestore } },
        changedBy: 'somebody',
        changedAt: context.at,
      });
    }
  }

  return restored;
}

/** Read the hand-set tag set off a ledger `beforeJson.tags`, DEFENSIVELY. `null` ⇒ skip (old row). */
function tagsFromSnapshot(before: unknown): TagKey[] | null {
  if (before === null || typeof before !== 'object') return null;
  const raw = (before as { tags?: unknown }).tags;
  if (!Array.isArray(raw)) return null;
  const keys: TagKey[] = [];
  for (const item of raw as readonly unknown[]) {
    if (item === null || typeof item !== 'object') continue;
    const rec = item as { type?: unknown; slug?: unknown };
    if (typeof rec.type === 'string' && typeof rec.slug === 'string') {
      keys.push({ type: rec.type, slug: rec.slug });
    }
  }
  return keys;
}

/** Read the default-variant shipping off a ledger `beforeJson.variant`, DEFENSIVELY. `null` ⇒ skip. */
function variantPatchFromSnapshot(before: unknown): VariantShippingPatch | null {
  if (before === null || typeof before !== 'object') return null;
  const raw = (before as { variant?: unknown }).variant;
  if (raw === null || raw === undefined || typeof raw !== 'object') return null;
  const rec = raw as { weightGrams?: unknown; dimensionsMm?: unknown };
  const patch: { weightGrams?: number; dimensionsMm?: DimensionsMm } = {};
  if (typeof rec.weightGrams === 'number' && Number.isInteger(rec.weightGrams) && rec.weightGrams > 0) {
    patch.weightGrams = rec.weightGrams;
  }
  const dims = rec.dimensionsMm;
  if (dims !== null && typeof dims === 'object') {
    const d = dims as { w?: unknown; h?: unknown; d?: unknown };
    if (
      typeof d.w === 'number' && d.w > 0 &&
      typeof d.h === 'number' && d.h > 0 &&
      typeof d.d === 'number' && d.d > 0
    ) {
      patch.dimensionsMm = { w: d.w, h: d.h, d: d.d };
    }
  }
  return patch;
}

/** Read the attribute snapshot off a ledger `beforeJson.attributes`, DEFENSIVELY (hostile jsonb). */
function attributePatchFromSnapshot(before: unknown): ProductAttributesPatch | null {
  if (before === null || typeof before !== 'object') return null;
  const attributes = (before as { attributes?: unknown }).attributes;
  if (attributes === null || typeof attributes !== 'object') return null;
  const source = attributes as Record<string, unknown>;

  const patch: {
    hsCode?: string | null;
    countryOfOrigin?: string | null;
    isHandmadeDeclaration?: boolean | null;
    netWeightGrams?: number | null;
    customsValueUsdMinor?: string | null;
    seoTitle?: string | null;
    seoDescription?: string | null;
    categoryId?: string;
  } = {};
  if (source.hsCode === null || typeof source.hsCode === 'string') patch.hsCode = source.hsCode;
  if (source.countryOfOrigin === null || typeof source.countryOfOrigin === 'string') {
    patch.countryOfOrigin = source.countryOfOrigin;
  }
  if (source.isHandmadeDeclaration === null || typeof source.isHandmadeDeclaration === 'boolean') {
    patch.isHandmadeDeclaration = source.isHandmadeDeclaration;
  }
  if (source.netWeightGrams === null || typeof source.netWeightGrams === 'number') {
    patch.netWeightGrams = source.netWeightGrams;
  }
  if (source.customsValueUsdMinor === null || typeof source.customsValueUsdMinor === 'string') {
    patch.customsValueUsdMinor = source.customsValueUsdMinor;
  }
  if (source.seoTitle === null || typeof source.seoTitle === 'string') patch.seoTitle = source.seoTitle;
  if (source.seoDescription === null || typeof source.seoDescription === 'string') {
    patch.seoDescription = source.seoDescription;
  }
  if (typeof source.categoryId === 'string') patch.categoryId = source.categoryId;
  return patch;
}

/** Read the toy-safety snapshot off a ledger `beforeJson.toySafety`, DEFENSIVELY. `null` ⇒ skip. */
function toySafetyPatchFromSnapshot(before: unknown): ToySafetyPatch | null {
  if (before === null || typeof before !== 'object') return null;
  const toy = (before as { toySafety?: unknown }).toySafety;
  if (toy === null || toy === undefined || typeof toy !== 'object') return null;
  const source = toy as Record<string, unknown>;

  const patch: {
    ageSuitabilityMonths?: number | null;
    hasLoosePartsDeclaration?: boolean;
    fillMaterial?: string | null;
    eyeType?: string | null;
    notUnder3DeclinedReason?: string | null;
    certificationDecision?: string | null;
    certificateReference?: string | null;
    decisionReason?: string | null;
  } = {};
  if (source.ageSuitabilityMonths === null || typeof source.ageSuitabilityMonths === 'number') {
    patch.ageSuitabilityMonths = source.ageSuitabilityMonths;
  }
  if (typeof source.hasLoosePartsDeclaration === 'boolean') {
    patch.hasLoosePartsDeclaration = source.hasLoosePartsDeclaration;
  }
  if (source.fillMaterial === null || typeof source.fillMaterial === 'string') {
    patch.fillMaterial = source.fillMaterial;
  }
  if (source.eyeType === null || typeof source.eyeType === 'string') {
    patch.eyeType = source.eyeType;
  }
  if (source.notUnder3DeclinedReason === null || typeof source.notUnder3DeclinedReason === 'string') {
    patch.notUnder3DeclinedReason = source.notUnder3DeclinedReason;
  }
  if (source.certificationDecision === null || typeof source.certificationDecision === 'string') {
    patch.certificationDecision = source.certificationDecision;
  }
  if (source.certificateReference === null || typeof source.certificateReference === 'string') {
    patch.certificateReference = source.certificateReference;
  }
  if (source.decisionReason === null || typeof source.decisionReason === 'string') {
    patch.decisionReason = source.decisionReason;
  }
  return patch;
}

/**
 * The five text fields off a ledger `beforeJson`, read DEFENSIVELY.
 *
 * It is JSON that `product.update` itself wrote (so it has exactly these keys), but it re-enters
 * the process as `unknown` from a `jsonb` column and is treated as hostile: only the five known
 * keys, only the right runtime types, and `null` distinguished from absent — a stored `null`
 * subtitle restores the column to `NULL`, an absent key leaves the column alone. Anything else on
 * the object is ignored, so a tampered ledger row cannot smuggle a sixth field into the `UPDATE`.
 */
function beforeAsPatch(before: unknown): ProductTextPatch {
  if (before === null || typeof before !== 'object') return {};
  const source = before as Record<string, unknown>;

  const patch: {
    title?: string;
    subtitle?: string | null;
    descriptionHtml?: string | null;
    storyHtml?: string | null;
    materialsDeclaration?: string;
  } = {};
  if (typeof source.title === 'string') patch.title = source.title;
  if (source.subtitle === null || typeof source.subtitle === 'string') {
    patch.subtitle = source.subtitle;
  }
  if (source.descriptionHtml === null || typeof source.descriptionHtml === 'string') {
    patch.descriptionHtml = source.descriptionHtml;
  }
  if (source.storyHtml === null || typeof source.storyHtml === 'string') {
    patch.storyHtml = source.storyHtml;
  }
  if (typeof source.materialsDeclaration === 'string') {
    patch.materialsDeclaration = source.materialsDeclaration;
  }
  return patch;
}

/* ------------------------------------------------------------------------------------------------
 * `product.previewPriceChange` — the READ that runs the guard and mints the intent token (33b §2.5).
 *
 * A `defineQuery`, not a `defineAction`: it WRITES NOTHING (no entity row, no `AuditLog` row — a
 * preview is not a mutation). It runs the guard server-side and hands back the verdict, the row's
 * current version, and a 5-minute single-use intent token bound to exactly what it read — the token
 * 33c must present to actually make the change. **Never trusts a client-supplied old price, floor,
 * currency or swing percent: the client sends the ids and the number she typed; the server decides
 * what it means.**
 * ---------------------------------------------------------------------------------------------- */

const PreviewPriceChangeSchema = z
  .object({
    variantId: z.uuid(),
    currency: z.enum(['INR', 'USD', 'GBP', 'EUR']),
    // Money on the wire is a DECIMAL STRING of minor units. `z.number()` loses precision above 2^53
    // and `z.bigint()` cannot be called from a browser; the `^\d+$` regex ALSO refuses a negative
    // outright (one of AC 8's two zero/negative layers), and the transform hands over a `bigint`.
    newPriceMinor: z
      .string()
      .regex(/^\d+$/, 'minor units, digits only')
      .transform((value) => BigInt(value)),
  })
  .strict();

/** The wire shape a browser sends (`newPriceMinor` a string); the handler sees the parsed `bigint`. */
export type PreviewPriceChangeInput = z.input<typeof PreviewPriceChangeSchema>;

export type PricePreview =
  | {
      readonly ok: true;
      readonly verdict: PriceGuardVerdict;
      /** The single-use token 33c must present to make this exact change. */
      readonly intentToken: string;
      /** The live row's version — the `expectedVersion` the client echoes back to 33c. */
      readonly version: number;
    }
  | {
      readonly ok: false;
      readonly code: 'PRICE_NOT_POSITIVE' | 'PRICE_UNCHANGED' | 'CURRENCY_UNPRICED';
      readonly message: string;
    };

export const previewPriceChange = defineQuery<z.output<typeof PreviewPriceChangeSchema>, PricePreview>({
  id: 'product.previewPriceChange',
  // The SAME capability the change itself needs (SEC-229): a preview is the first half of a price
  // change, not a weaker, separately-grantable act. There is no `price.preview` capability.
  capability: 'price.write',
  schema: PreviewPriceChangeSchema,
  handler: previewPriceChangeHandler,
});

async function previewPriceChangeHandler(
  context: QueryContext,
  input: z.output<typeof PreviewPriceChangeSchema>,
): Promise<PricePreview> {
  const newPrice = money(input.newPriceMinor, input.currency);

  // Zero (a negative was already refused by the `^\d+$` regex) — REFUSED, never guarded (§24.4.4
  // step 3(d), NN-12). The domain layer, run here too, is AC 8's second zero/negative check.
  try {
    assertPricePositive(newPrice);
  } catch (error) {
    if (error instanceof PriceNotPositiveError) {
      return { ok: false, code: 'PRICE_NOT_POSITIVE', message: error.message };
    }
    throw error;
  }

  // The live price, read SERVER-SIDE — never a price/floor/currency the client sent (SEC-229).
  // Phase 35g.1 §C: a `null` here is NOT `CURRENCY_UNPRICED` — it is the FIRST price for this
  // (variant, currency), which `product.updatePrice` now creates through this same guarded flow. So
  // the preview PROCEEDS: it runs the guard with `oldPrice = null` (no swing/digit-count, a "first
  // price" sentence) and mints a token bound to the first-price sentinel. (`CURRENCY_UNPRICED`
  // remains the honest answer for the storefront read path; it is no longer reachable here.)
  const live = await readVariantPrice(consoleDatabase.db, input.variantId, input.currency);

  // A no-op is refused before it could cost a step-up or a ledger row in 33c (§24.4.4; code is
  // 33a's). Only an EXISTING price can be a no-op; a first price has nothing it could already equal.
  if (live !== null && live.priceMinor === input.newPriceMinor) {
    return {
      ok: false,
      code: 'PRICE_UNCHANGED',
      message: 'That is the price it is already set to, so there is nothing to change.',
    };
  }

  // The swing threshold from the `Setting` ROW (NN-07), never `evaluatePriceChange`'s concern — the
  // guard is pure and takes the number as an argument (33a). `oldPrice = null` for a first price:
  // the pure guard handles the null-prior case explicitly (never `old = 0`).
  const swingPercent = await readPriceGuardSwingPercent();
  const verdict = evaluatePriceChange({
    oldPrice: live === null ? null : money(live.priceMinor, input.currency),
    newPrice,
    costFloor: live === null || live.costFloorMinor === null ? null : money(live.costFloorMinor, input.currency),
    swingPercent,
  });

  // Mint the token bound to exactly what the server read/derived: the actor from the SESSION, the
  // old price from the ROW (or the first-price sentinel when there is none), the new price from the
  // validated request. 33c proceeds only against a token whose every binding still matches — and
  // only once (the nonce is burned on verify).
  const intentToken = intentTokenService.mint(
    {
      actorId: context.actorId,
      variantId: input.variantId,
      currency: input.currency,
      oldPriceMinor: live === null ? FIRST_PRICE_TOKEN_OLD_MINOR : live.priceMinor.toString(),
      newPriceMinor: input.newPriceMinor.toString(),
    },
    generateNonce(),
    context.at,
  );

  // A first price has no prior row, so no version to echo; the create path does not check
  // `expectedVersion` (there is nothing to be stale against), but the schema still requires a
  // positive integer, so the preview hands back `1` as an inert, schema-valid placeholder.
  return { ok: true, verdict, intentToken, version: live === null ? 1 : live.version };
}

/* ------------------------------------------------------------------------------------------------
 * `product.softDelete` — the guarded, cascading soft delete (phase 32d §2.2).
 * ---------------------------------------------------------------------------------------------- */

const SoftDeleteProductSchema = z
  .object({
    productId: z.uuid(),
    expectedVersion: ExpectedVersionSchema,
    idempotencyKey: IdempotencyKeySchema,
    // Guarded ⇒ `.strict()` must list `reason` (the kernel reads it from the raw payload).
    reason: ReasonSchema,
    // `FR-STUDIO-050`: a previously-published Product may never become a bare 404, so the delete
    // carries the redirect decision as an INPUT. GONE writes no Redirect (the 410 page is later).
    redirect: z.discriminatedUnion('mode', [
      z.object({ mode: z.literal('REDIRECT'), targetProductId: z.uuid() }),
      z.object({ mode: z.literal('GONE') }),
    ]),
  })
  .strict();

export type SoftDeleteProductInput = z.infer<typeof SoftDeleteProductSchema>;

type ProductDeleteEntity = { readonly id: string; readonly deleted: true; readonly cascade: ProductCascadeSet };

export const softDeleteProduct = defineAction<SoftDeleteProductInput, ProductDeleteEntity>({
  id: 'product.softDelete',
  capability: 'catalogue.delete',
  guarded: true,
  stepUpClass: 'DELETION',
  reasonRequired: true,
  studio: true,
  undoable: true,
  auditEntity: 'Product',
  alert: 'DELETION',
  versioned: true,
  schema: SoftDeleteProductSchema,
  handler: softDeleteProductHandler,
});

async function softDeleteProductHandler(
  context: ActionContext,
  tx: Tx,
  input: SoftDeleteProductInput,
): Promise<{ before: unknown; after: unknown; entity: ProductDeleteEntity; entityId: string }> {
  const facts = await readProductDeleteFacts(tx, input.productId);
  if (facts === null) {
    throw new StaleVersionError({
      current: { value: null, version: 0 },
      submitted: { value: { productId: input.productId } },
      changedBy: 'somebody',
      changedAt: context.at,
    });
  }

  // The sold rule (§2.2): a sold PIECE blocks — historic orders alone do not (DM-02).
  const refusal = productDeletionRefusal({ ownsSoldPiece: facts.ownsSoldPiece });
  if (refusal !== null) throw new ActionRefusedError('PIECE_SOLD_NOT_DELETABLE', refusal.message);

  // Resolve the redirect target to a path HERE, so the repository never decides the redirect.
  let redirectToPath: string | null = null;
  if (input.redirect.mode === 'REDIRECT') {
    const targetSlug = await readProductSlug(tx, input.redirect.targetProductId);
    if (targetSlug === null) {
      // A redirect to a missing or deleted target would be a 301 into a 404 — refuse instead.
      throw new StaleVersionError({
        current: { value: null, version: 0 },
        submitted: { value: { targetProductId: input.redirect.targetProductId } },
        changedBy: 'somebody',
        changedAt: context.at,
      });
    }
    redirectToPath = `/products/${targetSlug}`;
  }

  const reason = context.reason ?? input.reason;
  const set = await cascadeSoftDeleteProduct(tx, {
    productId: input.productId,
    expectedVersion: input.expectedVersion,
    deletedBy: context.actorId,
    reason,
    fromPath: `/products/${facts.slug}`,
    redirectToPath,
  });
  if (set === null) {
    throw new StaleVersionError({
      current: { value: null, version: facts.version },
      submitted: { value: { productId: input.productId, expectedVersion: input.expectedVersion } },
      changedBy: 'another device',
      changedAt: context.at,
    });
  }

  // `FR-STUDIO-052`: one `AuditLog` row PER cascaded entity (the sanctioned exception to one-row-
  // per-mutation). The kernel writes the top-level Product row and the ONE DELETION AlertEvent;
  // these are the children, in the SAME transaction.
  const cascaded: readonly (readonly [string, readonly string[]])[] = [
    ['ProductVariant', set.variantIds],
    ['InventoryItem', set.inventoryIds],
    ['Piece', set.pieceIds],
    ['Media', set.mediaIds],
  ];
  for (const [entityType, entityIds] of cascaded) {
    for (const entityId of entityIds) {
      await withAudit(tx, {
        at: context.at,
        actorType: 'OWNER',
        actorId: context.actorId,
        mode: context.auditMode,
        entityType,
        entityId,
        action: 'product.softDelete',
        beforeJson: null,
        afterJson: { deleted: true, cascadedFrom: input.productId },
        reason,
        ip: context.ip,
        userAgent: context.userAgent,
        idempotencyKey: null,
      });
    }
  }

  return {
    before: { slug: facts.slug, wasPublished: facts.wasPublished },
    // The cascaded set rides `afterJson.cascade`; `restore` reads it back verbatim (AC 5).
    after: { deleted: true, cascade: set, redirectWritten: redirectToPath !== null },
    entity: { id: input.productId, deleted: true, cascade: set },
    entityId: input.productId,
  };
}

/* ------------------------------------------------------------------------------------------------
 * `product.restore` — back as DRAFT, exactly the recorded set, redirect removed (phase 32d §2.3).
 * ---------------------------------------------------------------------------------------------- */

const RestoreProductSchema = z
  .object({
    productId: z.uuid(),
    expectedVersion: ExpectedVersionSchema,
    idempotencyKey: IdempotencyKeySchema,
  })
  .strict();

export type RestoreProductInput = z.infer<typeof RestoreProductSchema>;

type ProductRestoreEntity = { readonly id: string; readonly status: string };

// `catalogue.delete`, not `catalogue.relist` (§2.3); NOT undoable (undoing a restore is a delete,
// and a delete is guarded — restore it, then delete it if you meant to).
export const restoreProduct = defineAction<RestoreProductInput, ProductRestoreEntity>({
  id: 'product.restore',
  capability: 'catalogue.delete',
  guarded: false,
  reasonRequired: false,
  studio: true,
  undoable: false,
  auditEntity: 'Product',
  versioned: true,
  schema: RestoreProductSchema,
  handler: restoreProductHandler,
});

async function restoreProductHandler(
  context: ActionContext,
  tx: Tx,
  input: RestoreProductInput,
): Promise<{ before: unknown; after: unknown; entity: ProductRestoreEntity; entityId: string }> {
  // The set comes from the delete's ledger row, never a re-derivation (AC 5).
  const set = await findLatestDeleteCascade(tx, input.productId);
  if (set === null) {
    throw new StaleVersionError({
      current: { value: null, version: 0 },
      submitted: { value: { productId: input.productId } },
      changedBy: 'somebody',
      changedAt: context.at,
    });
  }

  const restored = await restoreProductCascade(tx, {
    set,
    restoredBy: context.actorId,
    expectedVersion: input.expectedVersion,
  });
  if (!restored) {
    throw new StaleVersionError({
      current: { value: null, version: input.expectedVersion },
      submitted: { value: { productId: input.productId, expectedVersion: input.expectedVersion } },
      changedBy: 'another device',
      changedAt: context.at,
    });
  }

  return {
    before: { deleted: true },
    after: { status: RESTORED_PRODUCT_STATUS },
    entity: { id: input.productId, status: RESTORED_PRODUCT_STATUS },
    entityId: input.productId,
  };
}

/**
 * The five text fields, and nothing else, on their way into `beforeJson`/`afterJson`.
 *
 * The version, the id and the idempotency key are deliberately absent: the key is a correlation
 * value and has its own column (DM-11 — it never appears in a payload), and the id is the ledger
 * row's `entityId`.
 */
function patchOf(source: ProductTextPatch): ProductTextPatch {
  const patch: {
    title?: string;
    subtitle?: string | null;
    descriptionHtml?: string | null;
    storyHtml?: string | null;
    materialsDeclaration?: string;
  } = {};
  if (source.title !== undefined) patch.title = source.title;
  if (source.subtitle !== undefined) patch.subtitle = source.subtitle;
  if (source.descriptionHtml !== undefined) patch.descriptionHtml = source.descriptionHtml;
  if (source.storyHtml !== undefined) patch.storyHtml = source.storyHtml;
  if (source.materialsDeclaration !== undefined) {
    patch.materialsDeclaration = source.materialsDeclaration;
  }
  return patch;
}

/* ================================================================================================
 * Phase 35c — the four remaining product write actions (PRD §10.3): create, publish, unpublish,
 * archive. Each goes through the SAME `defineAction` kernel (default deny -> capability -> Zod ->
 * transaction -> ONE AuditLog row in that transaction -> {ok, entity, auditId}); each is
 * registered, so `audit.undo` and the adversarial suite pick them up with no edit elsewhere. The
 * price path is phase 33's alone — there is NO VariantPrice write anywhere below.
 * ============================================================================================== */

type ProductStatusEntity = {
  readonly id: string;
  readonly status: string;
  readonly version: number;
};

/* ------------------------------------------------------------------------------------------------
 * `product.create` (catalogue.write) — the three-question start (ADM-004).
 * ---------------------------------------------------------------------------------------------- */

const CreateProductSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    // The four purchasable start states. SOLD_ARCHIVED is not a thing you START a product as.
    availabilityType: z.enum(['ONE_OF_A_KIND', 'LIMITED_STOCK', 'MADE_TO_ORDER', 'PRE_ORDER']),
    categoryId: z.uuid(),
    idempotencyKey: IdempotencyKeySchema,
    // Deliberately NOT versioned: there is no prior version at creation. No price, no customs, no
    // quantity — those are set later (price is phase 33's path; customs/quantity are gate/phase-36).
  })
  .strict();

export type CreateProductInput = z.infer<typeof CreateProductSchema>;

/**
 * A DRAFT from three answers. MADE_TO_ORDER and PRE_ORDER are refused HERE, honestly: their
 * DB-required fields (monthly capacity / release date) are phase 36's editor and cannot be supplied
 * from the three-question start — fabricating them would be a lie about the piece (SM-07).
 */
const CREATABLE_TYPES: ReadonlySet<string> = new Set(['ONE_OF_A_KIND', 'LIMITED_STOCK']);
const AVAILABILITY_NOT_YET_CREATABLE_MESSAGE =
  'You can start a one-of-a-kind or a small-batch piece here. Made-to-order and pre-order pieces ' +
  'need a monthly capacity or a release date first, and that panel is still being built.';

export const createProduct = defineAction<CreateProductInput, CreatedProduct>(
  {
    id: 'product.create',
    capability: 'catalogue.write',
    guarded: false,
    reasonRequired: false,
    studio: true,
    // Undoing a create is a delete, and a delete is its own guarded action (`product.softDelete`).
    undoable: false,
    auditEntity: 'Product',
    versioned: false,
    schema: CreateProductSchema,
    handler: createProductHandler,
  },
  { transaction: actionTransaction },
);

async function createProductHandler(
  context: ActionContext,
  tx: Tx,
  input: CreateProductInput,
): Promise<{ before: unknown; after: unknown; entity: CreatedProduct; entityId: string }> {
  if (!CREATABLE_TYPES.has(input.availabilityType)) {
    throw new ActionRefusedError(
      'AVAILABILITY_NOT_YET_CREATABLE',
      AVAILABILITY_NOT_YET_CREATABLE_MESSAGE,
    );
  }

  const created = await createProductGraph(tx, {
    title: input.title,
    availabilityType: input.availabilityType as CreatableAvailabilityType,
    categoryId: input.categoryId,
  });

  // FLOW-21, through the no-op sink (real delivery is phase 48). Server-side only; no admin script.
  emitAnalyticsEvent(ANALYTICS_EVENTS.PRODUCT_CREATED, {
    productId: created.id,
    availabilityType: input.availabilityType,
  });

  return {
    before: null,
    after: {
      status: created.status,
      availabilityType: created.availabilityType,
      slug: created.slug,
      variantId: created.variantId,
      pieceCode: created.pieceCode,
    },
    entity: created,
    entityId: created.id,
  };
}

/* ------------------------------------------------------------------------------------------------
 * `product.publish` (catalogue.publish) — re-runs the gate server-side against FRESH DB state.
 * ---------------------------------------------------------------------------------------------- */

const PublishProductSchema = z
  .object({
    productId: z.uuid(),
    expectedVersion: ExpectedVersionSchema,
    idempotencyKey: IdempotencyKeySchema,
  })
  .strict();

export type PublishProductInput = z.infer<typeof PublishProductSchema>;

export const publishProduct = defineAction<PublishProductInput, ProductStatusEntity>(
  {
    id: 'product.publish',
    capability: 'catalogue.publish',
    guarded: false,
    reasonRequired: false,
    studio: true,
    undoable: false, // the inverse is `product.unpublish`, its own audited action.
    auditEntity: 'Product',
    versioned: true,
    schema: PublishProductSchema,
    handler: publishProductHandler,
  },
  { transaction: actionTransaction },
);

async function publishProductHandler(
  context: ActionContext,
  tx: Tx,
  input: PublishProductInput,
): Promise<{ before: unknown; after: unknown; entity: ProductStatusEntity; entityId: string }> {
  // FRESHLY loaded state — never a client "gatePassed" flag (SEC-ADM-20). A missing/soft-deleted
  // Product answers like a stale one (no oracle).
  const facts = await loadPublishGateInput(tx, input.productId);
  if (facts === null) {
    throw new StaleVersionError({
      current: { value: null, version: 0 },
      submitted: { value: { productId: input.productId } },
      changedBy: 'somebody',
      changedAt: context.at,
    });
  }
  if (facts.version !== input.expectedVersion) {
    throw new StaleVersionError({
      current: { value: { status: facts.status }, version: facts.version },
      submitted: { value: { expectedVersion: input.expectedVersion } },
      changedBy: 'another device',
      changedAt: context.at,
    });
  }

  // ADM-060 / ADM-003 — EVERY unmet condition, in one response. A non-empty result rolls the whole
  // transaction back (no status change, no ledger row): the Product STAYS DRAFT.
  const failures: GateFailure[] = evaluatePublishGate(facts.gateInput);
  if (failures.length > 0) {
    emitAnalyticsEvent(ANALYTICS_EVENTS.PRODUCT_PUBLISH_BLOCKED, {
      productId: input.productId,
      failureCount: failures.length,
    });
    throw new PublishGateFailedError(failures);
  }

  const updated = await updateProductStatus(tx, {
    id: input.productId,
    expectedVersion: input.expectedVersion,
    status: 'PUBLISHED',
    setPublishedAt: true,
  });
  if (updated === null) {
    throw new StaleVersionError({
      current: { value: { status: facts.status }, version: facts.version },
      submitted: { value: { expectedVersion: input.expectedVersion } },
      changedBy: 'another device',
      changedAt: context.at,
    });
  }

  // Success: FLOW-21 emit through the no-op sink. Storefront cache revalidation (the product tag +
  // the sitemap) is the route/UI layer's post-commit job in 35f (there is no UI or route in 35c),
  // and the kernel exposes no post-commit hook to do it from here — flagged for 35f.
  emitAnalyticsEvent(ANALYTICS_EVENTS.PRODUCT_PUBLISHED, { productId: input.productId });

  return {
    before: { status: facts.status },
    after: { status: 'PUBLISHED' },
    entity: { id: input.productId, status: updated.status, version: updated.version },
    entityId: input.productId,
  };
}

/* ------------------------------------------------------------------------------------------------
 * `product.unpublish` (catalogue.publish) — back to DRAFT, audited, no inventory touched.
 * ---------------------------------------------------------------------------------------------- */

const ProductStatusChangeSchema = z
  .object({
    productId: z.uuid(),
    expectedVersion: ExpectedVersionSchema,
    idempotencyKey: IdempotencyKeySchema,
  })
  .strict();

export type ProductStatusChangeInput = z.infer<typeof ProductStatusChangeSchema>;

export const unpublishProduct = defineAction<ProductStatusChangeInput, ProductStatusEntity>(
  {
    id: 'product.unpublish',
    capability: 'catalogue.publish',
    guarded: false,
    reasonRequired: false,
    studio: true,
    undoable: false,
    auditEntity: 'Product',
    versioned: true,
    schema: ProductStatusChangeSchema,
    handler: (context, tx, input) =>
      changeStatusHandler(context, tx, input, 'DRAFT', ANALYTICS_EVENTS.PRODUCT_UNPUBLISHED),
  },
  { transaction: actionTransaction },
);

/* ------------------------------------------------------------------------------------------------
 * `product.archive` (catalogue.publish) — soft, audited (DM-04). Never a hard delete.
 * ---------------------------------------------------------------------------------------------- */

export const archiveProduct = defineAction<ProductStatusChangeInput, ProductStatusEntity>(
  {
    id: 'product.archive',
    capability: 'catalogue.publish',
    guarded: false,
    reasonRequired: false,
    studio: true,
    undoable: false,
    auditEntity: 'Product',
    versioned: true,
    schema: ProductStatusChangeSchema,
    handler: (context, tx, input) =>
      changeStatusHandler(context, tx, input, 'ARCHIVED', ANALYTICS_EVENTS.PRODUCT_ARCHIVED),
  },
  { transaction: actionTransaction },
);

/** The shared body of unpublish/archive: an optimistic status move + FLOW-21 emit. */
async function changeStatusHandler(
  context: ActionContext,
  tx: Tx,
  input: ProductStatusChangeInput,
  status: 'DRAFT' | 'ARCHIVED',
  event: (typeof ANALYTICS_EVENTS)[keyof typeof ANALYTICS_EVENTS],
): Promise<{ before: unknown; after: unknown; entity: ProductStatusEntity; entityId: string }> {
  const facts = await readProductStatus(tx, input.productId);
  if (facts === null) {
    throw new StaleVersionError({
      current: { value: null, version: 0 },
      submitted: { value: { productId: input.productId } },
      changedBy: 'somebody',
      changedAt: context.at,
    });
  }

  const updated = await updateProductStatus(tx, {
    id: input.productId,
    expectedVersion: input.expectedVersion,
    status,
    setPublishedAt: false,
  });
  if (updated === null) {
    throw new StaleVersionError({
      current: { value: { status: facts.status }, version: facts.version },
      submitted: { value: { expectedVersion: input.expectedVersion } },
      changedBy: 'another device',
      changedAt: context.at,
    });
  }

  emitAnalyticsEvent(event, { productId: input.productId });

  return {
    before: { status: facts.status },
    after: { status },
    entity: { id: input.productId, status: updated.status, version: updated.version },
    entityId: input.productId,
  };
}

/* ================================================================================================
 * Phase 35d — the guarded slug change (with 301s that never chain) and the scheduled publish.
 * ============================================================================================== */

/* ------------------------------------------------------------------------------------------------
 * `product.updateSlug` (catalogue.write, GUARDED) — moves a published Product's address ONCE, and
 * writes the phase-15d `Redirect` row IN THE SAME TRANSACTION so no inbound link ever 404s.
 *
 * The slug field is read-only in the editor once `status <> DRAFT` (AC-08.5); this guarded action
 * is the ONLY way past it (a DRAFT's slug is still freely editable through `product.update`). It is
 * `guarded: true` with a `SETTINGS` step-up class — a slug change is an SEO-STRUCTURAL act (it
 * rewrites every inbound link), the nearest fit in the closed `GuardedActionClass` vocabulary
 * (`admin.unlockStudio` reads `MAINTENANCE` for the same "nearest existing class" reason; a
 * dedicated `SLUG`/`SEO` class would be a canon amendment, not a builder's call). Reason is
 * required and rides the `AuditLog` row.
 * ---------------------------------------------------------------------------------------------- */

/** A web address: lowercase words joined by single hyphens. Never transformed silently. */
const SlugSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'a web address is lowercase words joined by single hyphens');

const UpdateSlugSchema = z
  .object({
    productId: z.uuid(),
    expectedVersion: ExpectedVersionSchema,
    idempotencyKey: IdempotencyKeySchema,
    // Guarded ⇒ `.strict()` must list `reason` (the kernel reads it from the raw payload at step 4).
    reason: ReasonSchema,
    slug: SlugSchema,
  })
  .strict();

export type UpdateSlugInput = z.infer<typeof UpdateSlugSchema>;

type ProductSlugEntity = { readonly id: string; readonly slug: string; readonly version: number };

export const updateSlug = defineAction<UpdateSlugInput, ProductSlugEntity>(
  {
    id: 'product.updateSlug',
    capability: 'catalogue.write',
    guarded: true,
    stepUpClass: 'SETTINGS',
    reasonRequired: true,
    // ⛔ Studio (§10.3.1): a slug change is an SEO-structural act, Console-only — not an
    // edit-the-page action Studio Mode carries (PRD §10.3 B3).
    studio: false,
    // The inverse is another guarded slug change, not an undo (it would have to un-write a
    // Redirect and re-collapse a chain — a mutation, not a reversal).
    undoable: false,
    auditEntity: 'Product',
    // NOTE (flagged in the report): the closed `AlertType` enum (canon #36, eight values) has no
    // slug/SEO-structural member, so no `definition.alert` is set — inventing a ninth value is a
    // canon amendment, not a builder's call (exactly as 31b/33f flagged their gaps). The guarded
    // ceremony — a fresh `SETTINGS` step-up, a required reason and the one `AuditLog` row — is what
    // protects the act; `admin.unlockStudio` is likewise guarded with no `definition.alert`.
    versioned: true,
    schema: UpdateSlugSchema,
    handler: updateSlugHandler,
  },
  { transaction: actionTransaction },
);

async function updateSlugHandler(
  context: ActionContext,
  tx: Tx,
  input: UpdateSlugInput,
): Promise<{ before: unknown; after: unknown; entity: ProductSlugEntity; entityId: string }> {
  const facts = await readProductForSlugChange(tx, input.productId);
  if (facts === null) {
    // Missing or soft-deleted answers like a stale one — no IDOR oracle (SEC-229).
    throw new StaleVersionError({
      current: { value: null, version: 0 },
      submitted: { value: { productId: input.productId, slug: input.slug } },
      changedBy: 'somebody',
      changedAt: context.at,
    });
  }
  if (facts.version !== input.expectedVersion) {
    throw new StaleVersionError({
      current: { value: { slug: facts.slug }, version: facts.version },
      submitted: { value: { slug: input.slug, expectedVersion: input.expectedVersion } },
      changedBy: 'another device',
      changedAt: context.at,
    });
  }

  // MINE, and BEFORE `createRedirect` (35d §2.1 item 5): a duplicate slug is a Product rule, not a
  // Redirect rule. The copy is in Aarti's voice and the suggestion is a REAL, free address.
  if (await isSlugTaken(tx, { slug: input.slug, excludeProductId: input.productId })) {
    const suggestion = await suggestFreeSlug(tx, {
      baseSlug: input.slug,
      excludeProductId: input.productId,
    });
    throw new ActionRefusedError(
      'SLUG_TAKEN',
      `There's already a piece at this address. Try \`${suggestion}\`.`,
    );
  }

  const reason = context.reason ?? input.reason;
  const fromPath = pdpPath(facts.slug);
  const toPath = pdpPath(input.slug);

  // Phase 15d's `createRedirect`, ON THE SAME `tx`, WHILE the Product still carries the old slug —
  // so RD-5's sold-Piece check (which reads the Product at `fromPath`) still fires, and the chain
  // collapse / loop / self refusals are all its own. We write NO `Redirect` row and re-collapse no
  // chain. The `tx` cast bridges the kernel's execute-only `Tx` to the repository's drizzle `Tx`;
  // at runtime the kernel passes the real `dbUnpooled` transaction, which carries every method.
  try {
    await createRedirect(tx as unknown as Parameters<typeof createRedirect>[0], {
      fromPath,
      toPath,
      statusCode: 301,
      reason,
    });
  } catch (error: unknown) {
    surfaceRedirectRefusal(error);
  }

  // Only now move the slug, under the version — the real optimistic guard. Zero rows ⇒ the row
  // moved under her since the read above; the whole transaction (including the `Redirect` row and
  // its audit row) rolls back and nothing is written.
  const updated = await updateProductSlug(tx, {
    id: input.productId,
    expectedVersion: input.expectedVersion,
    slug: input.slug,
  });
  if (updated === null) {
    throw new StaleVersionError({
      current: { value: { slug: facts.slug }, version: facts.version },
      submitted: { value: { slug: input.slug, expectedVersion: input.expectedVersion } },
      changedBy: 'another device',
      changedAt: context.at,
    });
  }

  // Cache revalidation (the product tag + the sitemap) is the route/UI layer's POST-COMMIT job
  // (35g), for the same reason 35c's `product.publish` deferred it: the kernel exposes no
  // post-commit hook, and the handler runs inside the transaction. Flagged, not silently dropped.
  return {
    before: { slug: facts.slug },
    after: { slug: updated.slug, redirectFrom: fromPath, redirectTo: toPath },
    entity: { id: updated.id, slug: updated.slug, version: updated.version },
    entityId: updated.id,
  };
}

/**
 * Map phase 15d's named `createRedirect` refusals to the kernel's honest, actionable copy. Nothing
 * was written in any of them (each is thrown BEFORE the write), so the transaction rolls back and
 * the slug is unchanged. Re-throws anything unexpected untouched. Always throws (`never`).
 */
function surfaceRedirectRefusal(error: unknown): never {
  if (error instanceof RedirectSoldPieceError) {
    throw new ActionRefusedError(
      'REDIRECT_SOLD_PIECE',
      'This piece has sold, and a sold piece keeps its address forever — it is the record of a ' +
        'real object someone owns, so it is never redirected.',
    );
  }
  if (error instanceof RedirectSelfError) {
    throw new ActionRefusedError(
      'REDIRECT_SELF',
      'That is already this piece’s address, so there is nothing to change.',
    );
  }
  if (error instanceof RedirectLoopError) {
    throw new ActionRefusedError(
      'REDIRECT_LOOP',
      'That address would send visitors in a circle. Choose a different one.',
    );
  }
  if (error instanceof RedirectExistsError) {
    throw new ActionRefusedError(
      'REDIRECT_EXISTS',
      'This piece’s old address already forwards somewhere else, so it can’t be moved again ' +
        'from here.',
    );
  }
  throw error;
}

/* ------------------------------------------------------------------------------------------------
 * `product.schedule` (catalogue.publish) — publish later, gated NOW and gated AGAIN at fire time.
 *
 * Sets `status = SCHEDULED` and a chosen future `publishedAt`. Refuses a past `publishedAt`, and
 * runs `evaluatePublishGate` at scheduling time so nothing that CANNOT publish is ever scheduled
 * (a `PUBLISH_GATE_FAILED` leaves it DRAFT). `SCHEDULED` is not `DRAFT`, so 35a's
 * `trg_variant_has_inr_price` demands the INR price at COMMIT — correct and intended. The
 * fire-time re-gate is the job's (`jobs/publish-scheduled-product.ts`), never trusting this moment.
 * ---------------------------------------------------------------------------------------------- */

const ScheduleProductSchema = z
  .object({
    productId: z.uuid(),
    expectedVersion: ExpectedVersionSchema,
    idempotencyKey: IdempotencyKeySchema,
    // An ISO-8601 instant on the wire. Kept a STRING through the schema and parsed to a `Date` in
    // the handler: the past/future decision needs the server clock and belongs there, never in the
    // schema, and keeping input === output here sidesteps Zod's transform variance at registration.
    publishedAt: z
      .string()
      .refine((value) => value.length > 0 && !Number.isNaN(Date.parse(value)), {
        message: 'must be an ISO-8601 timestamp',
      }),
  })
  .strict();

export type ScheduleProductInput = z.infer<typeof ScheduleProductSchema>;

export const scheduleProductAction = defineAction<ScheduleProductInput, ProductStatusEntity>(
  {
    id: 'product.schedule',
    capability: 'catalogue.publish',
    guarded: false,
    reasonRequired: false,
    studio: true,
    undoable: false, // the inverse is `product.unpublish` / a re-schedule, its own audited action.
    auditEntity: 'Product',
    versioned: true,
    schema: ScheduleProductSchema,
    handler: scheduleProductHandler,
  },
  { transaction: actionTransaction },
);

async function scheduleProductHandler(
  context: ActionContext,
  tx: Tx,
  input: ScheduleProductInput,
): Promise<{ before: unknown; after: unknown; entity: ProductStatusEntity; entityId: string }> {
  const publishedAt = new Date(input.publishedAt);
  // FRESHLY loaded state — the same loader `product.publish` uses, so the gate judges what is
  // actually in the database (SEC-ADM-20). Missing/soft-deleted answers like a stale one.
  const facts = await loadPublishGateInput(tx, input.productId);
  if (facts === null) {
    throw new StaleVersionError({
      current: { value: null, version: 0 },
      submitted: { value: { productId: input.productId } },
      changedBy: 'somebody',
      changedAt: context.at,
    });
  }
  if (facts.version !== input.expectedVersion) {
    throw new StaleVersionError({
      current: { value: { status: facts.status }, version: facts.version },
      submitted: { value: { expectedVersion: input.expectedVersion } },
      changedBy: 'another device',
      changedAt: context.at,
    });
  }

  // A go-live time that has already passed is refused — the past is not a schedule.
  if (publishedAt.getTime() <= context.at.getTime()) {
    throw new ActionRefusedError(
      'PUBLISH_DATE_IN_PAST',
      'That time has already gone by. Pick a moment in the future for it to go live.',
    );
  }

  // The SAME ten-point gate as publish, run now (ADM-060). A non-empty result rolls the whole
  // transaction back: nothing is scheduled and the Product STAYS DRAFT.
  const failures: GateFailure[] = evaluatePublishGate(facts.gateInput);
  if (failures.length > 0) {
    emitAnalyticsEvent(ANALYTICS_EVENTS.PRODUCT_PUBLISH_BLOCKED, {
      productId: input.productId,
      failureCount: failures.length,
    });
    throw new PublishGateFailedError(failures);
  }

  const updated = await scheduleProduct(tx, {
    id: input.productId,
    expectedVersion: input.expectedVersion,
    publishedAt,
  });
  if (updated === null) {
    throw new StaleVersionError({
      current: { value: { status: facts.status }, version: facts.version },
      submitted: { value: { expectedVersion: input.expectedVersion } },
      changedBy: 'another device',
      changedAt: context.at,
    });
  }

  // FLOW-21, through the no-op sink (real delivery is phase 48). Server-side only; no admin script.
  emitAnalyticsEvent(ANALYTICS_EVENTS.PRODUCT_SCHEDULED, {
    productId: input.productId,
    publishedAt: publishedAt.toISOString(),
  });

  return {
    before: { status: facts.status },
    after: { status: 'SCHEDULED', publishedAt: publishedAt.toISOString() },
    entity: { id: input.productId, status: updated.status, version: updated.version },
    entityId: input.productId,
  };
}
