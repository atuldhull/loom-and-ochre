import 'server-only';

import {
  checkUploadedImage,
  MEDIA_ROLE_ORDER,
  MEDIA_MAX_UPLOAD_BYTES,
  newId,
  validateAltText,
} from '@repo/core';
import type { AltTextRejection } from '@repo/core';
import {
  AltTextRejectedError,
  ActionRefusedError,
  ExpectedVersionSchema,
  IdempotencyKeySchema,
  ReasonSchema,
  StaleVersionError,
  type ActionContext,
  type AltTextRejectionReason,
  type Tx,
} from '@repo/core/actions';
import { ANALYTICS_EVENTS, emitAnalyticsEvent } from '@repo/core/analytics';
import {
  insertMediaRow,
  insertMediaUpload,
  markMediaUploadFailed,
  markMediaUploadUploaded,
  nextMediaPosition,
  readMediaIdsForProduct,
  readMediaRow,
  readMediaUploadById,
  readMediaUploadByKey,
  readProductMediaOwner,
  setMediaPosition,
  softDeleteMediaRow,
  updateMediaAltAndRole,
  type MediaRow,
  type MediaUploadRow,
} from '@repo/db/repositories/media';
import { z } from 'zod';

import { applyGenerateZoomAsset } from '../jobs/generate-zoom-asset';

import { defineAction } from './_kernel/define-action';

/**
 * actions/media — the Media write path and the resumable-upload staging actions (phase 35e §2.2,
 * §2.3). Every one goes through the phase-32 `mutation()` kernel: default deny → capability →
 * step-up if guarded → strict Zod → transaction → exactly ONE `AuditLog` row in that transaction →
 * `{ ok, entity, auditId }`. Each is registered, so `audit.undo` and the adversarial suite pick it
 * up with no edit elsewhere.
 *
 * **`media.upload` is the ONLY path that inserts a `Media` row** (parent criterion 4). Everything
 * else here UPDATES or reads `Media`, or touches only the `MediaUpload` staging table. `Media` is
 * POLYMORPHIC — a Product's media is `ownerType = 'PRODUCT'`, `ownerId = productId`; there is no
 * `productId` column and this module never invents one.
 *
 * The word "cloudinary" is deliberately ABSENT from this file: the actions write OUR rows, never
 * the vendor's bytes. The signing route is where the vendor is reached (35e §2.1); the zoom job
 * decides zoom eligibility from `core/media` and stores a public id, never building a vendor URL.
 */

/** The locked eight roles as a Zod enum — a ninth value is a validation failure (35e §2.2). */
const MediaRoleSchema = z.enum(MEDIA_ROLE_ORDER);

/** A hex colour like `#1A1714` (canon §8.2 #9 — `Media.dominantHex` is `char(7)`). */
const DominantHexSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'a #RRGGBB hex colour');

/**
 * The browser's per-file id. It is a HOSTILE, browser-generated string (35e §2.3), so it is
 * constrained to a safe path-segment charset here — the signing route pins it into a Cloudinary
 * `public_id` and a `folder` must never be traversable out of.
 */
const ClientQueueIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/, 'a safe per-file id: letters, digits, underscore or hyphen');

/**
 * Honest, first-person copy for each `validateAltText` rejection (SM-09, ADM-095). The alt text is
 * mandatory and it is NOT the title — a blind buyer relies on it. Never "an error occurred".
 */
function altTextRejectionCopy(rejection: AltTextRejection): string {
  switch (rejection) {
    case 'EMPTY':
      return 'Every photo needs a short description of what is in it — a shopper using a screen reader relies on it. Add a sentence and try again.';
    case 'TOO_SHORT':
      return 'That description is too short to be useful. Say what the photo actually shows — the piece, its colours, the setting — in a full sentence.';
    case 'EQUALS_TITLE':
      return 'The description cannot just be the title. A screen reader already reads the title out — tell a blind shopper what this photo shows that the title does not.';
    case 'EQUALS_FILENAME':
      return 'That looks like the file’s name, not a description. Say what is in the photo — the piece, the texture, the colours.';
    case 'PLACEHOLDER_WORD':
      return '“Photo” or “image” is not a description. Say what the photo actually shows.';
    case 'PLACEHOLDER_PREFIX':
      return 'You do not need to start with “photo of” — a screen reader already says it is a picture. Just describe what is in it.';
  }
}

/** `AltTextRejection` (core/media) and `AltTextRejectionReason` (core/actions) are the same union;
 *  this identity mapping keeps the two framework-free modules from importing each other. */
function toRejectionReason(rejection: AltTextRejection): AltTextRejectionReason {
  return rejection;
}

/* ================================================================================================
 * media.upload — the ONE Media insert (media.write). {uploadId, role, altText}.
 * ============================================================================================== */

const UploadMediaSchema = z
  .object({
    uploadId: z.uuid(),
    role: MediaRoleSchema,
    altText: z.string().trim().min(1).max(1_000),
    idempotencyKey: IdempotencyKeySchema,
  })
  .strict();

export type UploadMediaInput = z.infer<typeof UploadMediaSchema>;

export const uploadMedia = defineAction<UploadMediaInput, MediaRow>({
  id: 'media.upload',
  capability: 'media.write',
  guarded: false,
  reasonRequired: false,
  studio: true,
  // Undoing an upload is a soft delete, which is its own guarded action (`media.softDelete`).
  undoable: false,
  auditEntity: 'Media',
  // NOT versioned: there is no prior version at insert (a staged upload is not a Media row).
  versioned: false,
  schema: UploadMediaSchema,
  handler: uploadMediaHandler,
});

async function uploadMediaHandler(
  context: ActionContext,
  tx: Tx,
  input: UploadMediaInput,
): Promise<{ before: unknown; after: unknown; entity: MediaRow; entityId: string }> {
  const upload = await readMediaUploadById(tx, input.uploadId);
  if (upload === null) {
    // Missing staging row and a wrong id answer the same way — no oracle (SEC-229).
    throw new StaleVersionError({
      current: { value: null, version: 0 },
      submitted: { value: { uploadId: input.uploadId } },
      changedBy: 'somebody',
      changedAt: context.at,
    });
  }

  // RE-DERIVE ownership of the staged upload's Product, freshly, inside the transaction.
  const owner = await readProductMediaOwner(tx, upload.productId);
  if (owner === null) {
    throw new StaleVersionError({
      current: { value: null, version: 0 },
      submitted: { value: { productId: upload.productId } },
      changedBy: 'somebody',
      changedAt: context.at,
    });
  }

  // A staged upload becomes a Media row only once Cloudinary actually has the bytes (35e §2.2).
  if (
    upload.status !== 'UPLOADED' ||
    upload.cloudinaryPublicId === null ||
    upload.width <= 0 ||
    upload.height <= 0
  ) {
    throw new ActionRefusedError(
      'MEDIA_UPLOAD_NOT_READY',
      'That photo has not finished uploading yet, so I cannot add it to the piece. Give it a moment, then try again — or if it failed, re-upload it.',
    );
  }

  // THE 49C CONTENT RE-CHECK, server-side, BEFORE the Media row (UP-5/UP-6). The signed upload's
  // `allowed_formats` fence + the pinned `format: jpg` re-encode bound the FORMAT (35e); this is the
  // lock behind that fence: the dimension and decompression-bomb (megapixel) guards, run against the
  // width/height Cloudinary reported at mark-uploaded — a 20 000 px image or a 100+ MP bomb is
  // refused here, and NO Media row is written. The magic-byte SNIFF is not run here because M1's
  // direct-to-Cloudinary flow never hands the bytes to this step; the sniffer (`sniffImageKind`) is
  // wired the moment a byte-bearing path exists (a server-proxied upload / a fetch-back check).
  const rejection49c = checkUploadedImage({
    surface: 'ADMIN_MEDIA',
    width: upload.width,
    height: upload.height,
  });
  if (rejection49c !== null) {
    throw new ActionRefusedError('UPLOAD_REJECTED', rejection49c.message);
  }

  // VALIDATE THE ALT TEXT IN THE ACTION (35b), against the LIVE title, the stored filename AND the
  // Cloudinary public id (ADM-095, G-2). On rejection: NO Media row, a named error carrying the
  // reason, and the FLOW-21 event — server-side, through the no-op sink (canon §6 rule 7).
  const rejection = validateAltText(input.altText, {
    productTitle: owner.title,
    originalFilename: upload.originalFilename,
    cloudinaryPublicId: upload.cloudinaryPublicId,
  });
  if (rejection !== null) {
    emitAnalyticsEvent(ANALYTICS_EVENTS.PRODUCT_ALT_TEXT_REJECTED, {
      productId: upload.productId,
      rejection,
    });
    throw new AltTextRejectedError(toRejectionReason(rejection), altTextRejectionCopy(rejection));
  }

  const position = await nextMediaPosition(tx, upload.productId);
  const mediaId = newId();
  const media = await insertMediaRow(tx, {
    id: mediaId,
    productId: upload.productId,
    role: input.role,
    altText: input.altText,
    cloudinaryPublicId: upload.cloudinaryPublicId,
    // Persist the filename or the rule dies with the staging row (35e §2.2): 35c's gate and
    // `media.update` keep re-validating alt text against it.
    originalFilename: upload.originalFilename,
    width: upload.width,
    height: upload.height,
    // dominantHex is the persisted LQIP placeholder — base64 LQIP is deferred AGAIN (35e §3).
    dominantHex: upload.dominantHex,
    position,
  });

  // Fire the zoom-asset derivation for a qualifying role, IN THIS TRANSACTION so it is atomic with
  // the insert and sees the row it just wrote (35e §2.4). Idempotent and keyed by mediaId; a
  // non-eligible role or a too-small source is a normal no-op that leaves zoomAssetPublicId NULL.
  await applyGenerateZoomAsset(tx, mediaId);

  return {
    before: null,
    after: {
      role: media.role,
      altText: media.altText,
      cloudinaryPublicId: media.cloudinaryPublicId,
      originalFilename: media.originalFilename,
      position: media.position,
    },
    entity: media,
    entityId: mediaId,
  };
}

/* ================================================================================================
 * media.update — alt text and role (media.write). {mediaId, expectedVersion, altText, role}.
 * ============================================================================================== */

const UpdateMediaSchema = z
  .object({
    mediaId: z.uuid(),
    expectedVersion: ExpectedVersionSchema,
    altText: z.string().trim().min(1).max(1_000),
    role: MediaRoleSchema,
    idempotencyKey: IdempotencyKeySchema,
  })
  .strict();

export type UpdateMediaInput = z.infer<typeof UpdateMediaSchema>;

export const updateMedia = defineAction<UpdateMediaInput, MediaRow>({
  id: 'media.update',
  capability: 'media.write',
  guarded: false,
  reasonRequired: false,
  studio: true,
  undoable: true,
  auditEntity: 'Media',
  versioned: true,
  schema: UpdateMediaSchema,
  handler: updateMediaHandler,
});

async function updateMediaHandler(
  context: ActionContext,
  tx: Tx,
  input: UpdateMediaInput,
): Promise<{ before: unknown; after: unknown; entity: MediaRow; entityId: string }> {
  const before = await readMediaRow(tx, input.mediaId);
  if (before === null) {
    throw new StaleVersionError({
      current: { value: null, version: 0 },
      submitted: { value: { mediaId: input.mediaId } },
      changedBy: 'somebody',
      changedAt: context.at,
    });
  }

  const owner = await readProductMediaOwner(tx, before.ownerId);
  if (owner === null) {
    throw new StaleVersionError({
      current: { value: null, version: 0 },
      submitted: { value: { productId: before.ownerId } },
      changedBy: 'somebody',
      changedAt: context.at,
    });
  }

  // THE SAME `validateAltText` call as upload — against the live title and the row's STORED
  // filename and cloudinaryPublicId. There is no second rule set and no way to edit alt text INTO
  // an invalid state (35e §2.2).
  const rejection = validateAltText(input.altText, {
    productTitle: owner.title,
    originalFilename: before.originalFilename,
    cloudinaryPublicId: before.cloudinaryPublicId,
  });
  if (rejection !== null) {
    emitAnalyticsEvent(ANALYTICS_EVENTS.PRODUCT_ALT_TEXT_REJECTED, {
      productId: before.ownerId,
      rejection,
    });
    throw new AltTextRejectedError(toRejectionReason(rejection), altTextRejectionCopy(rejection));
  }

  const updated = await updateMediaAltAndRole(tx, {
    id: input.mediaId,
    expectedVersion: input.expectedVersion,
    altText: input.altText,
    role: input.role,
  });
  if (updated === null) {
    // Zero rows ⇒ the row moved under the caller (SM-12), never a silent overwrite.
    throw new StaleVersionError({
      current: { value: { altText: before.altText, role: before.role }, version: before.version },
      submitted: { value: { altText: input.altText, role: input.role } },
      changedBy: 'another device',
      changedAt: context.at,
    });
  }

  return {
    before: { altText: before.altText, role: before.role },
    after: { altText: updated.altText, role: updated.role },
    entity: updated,
    entityId: updated.id,
  };
}

/* ================================================================================================
 * media.reorder — the gallery order within an owner (media.write). {productId, orderedIds}.
 * ============================================================================================== */

const ReorderMediaSchema = z
  .object({
    productId: z.uuid(),
    // An explicit ordered list of ids, not a drag event (35e §2.2). Non-empty, no duplicates.
    orderedIds: z.array(z.uuid()).min(1).max(64),
    idempotencyKey: IdempotencyKeySchema,
  })
  .strict();

export type ReorderMediaInput = z.infer<typeof ReorderMediaSchema>;

type ReorderEntity = { readonly productId: string; readonly order: readonly string[] };

export const reorderMedia = defineAction<ReorderMediaInput, ReorderEntity>({
  id: 'media.reorder',
  capability: 'media.write',
  guarded: false,
  reasonRequired: false,
  studio: true,
  undoable: false,
  // A reorder is about a Product's gallery, so the ledger row anchors on the Product.
  auditEntity: 'Product',
  versioned: false,
  schema: ReorderMediaSchema,
  handler: reorderMediaHandler,
});

async function reorderMediaHandler(
  context: ActionContext,
  tx: Tx,
  input: ReorderMediaInput,
): Promise<{ before: unknown; after: unknown; entity: ReorderEntity; entityId: string }> {
  const owner = await readProductMediaOwner(tx, input.productId);
  if (owner === null) {
    throw new StaleVersionError({
      current: { value: null, version: 0 },
      submitted: { value: { productId: input.productId } },
      changedBy: 'somebody',
      changedAt: context.at,
    });
  }

  const live = await readMediaIdsForProduct(tx, input.productId);

  // The submitted list must be EXACTLY the live set — same members, no more, no fewer, no dupes.
  // Anything else is either a stale view or a forged id; both answer STALE_VERSION (no oracle —
  // the disclosed ids are this owner's own gallery on a single-owner shop).
  const submitted = new Set(input.orderedIds);
  const liveSet = new Set(live);
  const sameSet =
    submitted.size === input.orderedIds.length &&
    submitted.size === liveSet.size &&
    [...submitted].every((id) => liveSet.has(id));
  if (!sameSet) {
    throw new StaleVersionError({
      current: { value: { order: live }, version: 0 },
      submitted: { value: { order: input.orderedIds } },
      changedBy: 'another device',
      changedAt: context.at,
    });
  }

  // Apply the new positions, scoped to this owner. Boring and explicit: one UPDATE per id.
  for (let position = 0; position < input.orderedIds.length; position += 1) {
    await setMediaPosition(tx, {
      id: input.orderedIds[position]!,
      productId: input.productId,
      position,
    });
  }

  return {
    before: { order: live },
    after: { order: input.orderedIds },
    entity: { productId: input.productId, order: input.orderedIds },
    entityId: input.productId,
  };
}

/* ================================================================================================
 * media.softDelete — GUARDED (media.delete). {mediaId, expectedVersion, reason}.
 * ============================================================================================== */

const SoftDeleteMediaSchema = z
  .object({
    mediaId: z.uuid(),
    expectedVersion: ExpectedVersionSchema,
    idempotencyKey: IdempotencyKeySchema,
    // Guarded ⇒ `.strict()` must list `reason` (the kernel reads it from the raw payload at step 4).
    reason: ReasonSchema,
  })
  .strict();

export type SoftDeleteMediaInput = z.infer<typeof SoftDeleteMediaSchema>;

type MediaDeleteEntity = { readonly id: string; readonly deleted: true };

export const softDeleteMedia = defineAction<SoftDeleteMediaInput, MediaDeleteEntity>({
  id: 'media.softDelete',
  capability: 'media.delete',
  guarded: true,
  stepUpClass: 'DELETION',
  reasonRequired: true,
  studio: true,
  undoable: true,
  auditEntity: 'Media',
  alert: 'DELETION',
  versioned: true,
  schema: SoftDeleteMediaSchema,
  handler: softDeleteMediaHandler,
});

async function softDeleteMediaHandler(
  context: ActionContext,
  tx: Tx,
  input: SoftDeleteMediaInput,
): Promise<{ before: unknown; after: unknown; entity: MediaDeleteEntity; entityId: string }> {
  const before = await readMediaRow(tx, input.mediaId);
  if (before === null) {
    throw new StaleVersionError({
      current: { value: null, version: 0 },
      submitted: { value: { mediaId: input.mediaId } },
      changedBy: 'somebody',
      changedAt: context.at,
    });
  }

  // Deleting the last HERO is ALLOWED here — the publish gate (35c cond 1) refuses the PUBLISH,
  // never this delete (35e §2.2). There is deliberately no second, softer gate.
  const reason = context.reason ?? input.reason;
  const deleted = await softDeleteMediaRow(tx, {
    id: input.mediaId,
    expectedVersion: input.expectedVersion,
    deletedBy: context.actorId,
    deleteReason: reason,
    at: context.at,
  });
  if (deleted === null) {
    throw new StaleVersionError({
      current: { value: { role: before.role }, version: before.version },
      submitted: { value: { mediaId: input.mediaId, expectedVersion: input.expectedVersion } },
      changedBy: 'another device',
      changedAt: context.at,
    });
  }

  return {
    before: { altText: before.altText, role: before.role, deleted: false },
    after: { deleted: true, deleteReason: reason },
    entity: { id: input.mediaId, deleted: true },
    entityId: input.mediaId,
  };
}

/* ================================================================================================
 * The staging actions (media.write) — they write ONLY MediaUpload, never Media/status/money/stock.
 * PROPOSED REGISTRY ADDITIONS (not in §10.3): mediaUpload.enqueue / .markUploaded / .markFailed.
 * All three take productId and RE-DERIVE ownership every time, locating the row by the FULL
 * (productId, clientQueueId) key — never clientQueueId alone (a hostile browser string).
 * ============================================================================================== */

const EnqueueMediaUploadSchema = z
  .object({
    productId: z.uuid(),
    clientQueueId: ClientQueueIdSchema,
    originalFilename: z.string().trim().min(1).max(255),
    // Oversize is a Zod failure (INVALID_INPUT) before any staging row exists — the server pins the
    // ceiling (35e §2.1); the constant lives in core so no one keeps a second copy of it.
    bytes: z.number().int().positive().max(MEDIA_MAX_UPLOAD_BYTES),
    idempotencyKey: IdempotencyKeySchema,
  })
  .strict();

export type EnqueueMediaUploadInput = z.infer<typeof EnqueueMediaUploadSchema>;

export const enqueueMediaUpload = defineAction<EnqueueMediaUploadInput, MediaUploadRow>({
  id: 'mediaUpload.enqueue',
  capability: 'media.write',
  guarded: false,
  reasonRequired: false,
  studio: true,
  undoable: false,
  // MediaUpload is not a canon audit entity; the staging action is about the Product's queue.
  auditEntity: 'Product',
  versioned: false,
  schema: EnqueueMediaUploadSchema,
  handler: enqueueMediaUploadHandler,
});

async function enqueueMediaUploadHandler(
  context: ActionContext,
  tx: Tx,
  input: EnqueueMediaUploadInput,
): Promise<{ before: unknown; after: unknown; entity: MediaUploadRow; entityId: string }> {
  const owner = await readProductMediaOwner(tx, input.productId);
  if (owner === null) {
    throw new StaleVersionError({
      current: { value: null, version: 0 },
      submitted: { value: { productId: input.productId } },
      changedBy: 'somebody',
      changedAt: context.at,
    });
  }

  // IDEMPOTENT on (productId, clientQueueId): READ FIRST in the transaction and return the existing
  // row — do NOT rely on catching the unique-violation (35e §2.3). A reload replays the queue.
  const existing = await readMediaUploadByKey(tx, {
    productId: input.productId,
    clientQueueId: input.clientQueueId,
  });
  if (existing !== null) {
    return {
      before: { clientQueueId: existing.clientQueueId, status: existing.status },
      after: { clientQueueId: existing.clientQueueId, status: existing.status, replayed: true },
      entity: existing,
      entityId: input.productId,
    };
  }

  const created = await insertMediaUpload(tx, {
    id: newId(),
    productId: input.productId,
    clientQueueId: input.clientQueueId,
    originalFilename: input.originalFilename,
    bytes: input.bytes,
  });

  return {
    before: null,
    after: { clientQueueId: created.clientQueueId, status: created.status },
    entity: created,
    entityId: input.productId,
  };
}

const MarkUploadedSchema = z
  .object({
    productId: z.uuid(),
    clientQueueId: ClientQueueIdSchema,
    cloudinaryPublicId: z.string().trim().min(1).max(500),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    dominantHex: DominantHexSchema.nullable().optional(),
    idempotencyKey: IdempotencyKeySchema,
  })
  .strict();

export type MarkUploadedInput = z.infer<typeof MarkUploadedSchema>;

export const markMediaUploadUploadedAction = defineAction<MarkUploadedInput, MediaUploadRow>({
  id: 'mediaUpload.markUploaded',
  capability: 'media.write',
  guarded: false,
  reasonRequired: false,
  studio: true,
  undoable: false,
  auditEntity: 'Product',
  versioned: false,
  schema: MarkUploadedSchema,
  handler: markUploadedHandler,
});

async function markUploadedHandler(
  context: ActionContext,
  tx: Tx,
  input: MarkUploadedInput,
): Promise<{ before: unknown; after: unknown; entity: MediaUploadRow; entityId: string }> {
  const owner = await readProductMediaOwner(tx, input.productId);
  if (owner === null) {
    throw new StaleVersionError({
      current: { value: null, version: 0 },
      submitted: { value: { productId: input.productId } },
      changedBy: 'somebody',
      changedAt: context.at,
    });
  }

  // Locate by the FULL (productId, clientQueueId) key. A valid clientQueueId under ANOTHER Product's
  // id matches no row → refused, nothing changes (35e §2.3, ownership).
  const updated = await markMediaUploadUploaded(tx, {
    productId: input.productId,
    clientQueueId: input.clientQueueId,
    cloudinaryPublicId: input.cloudinaryPublicId,
    width: input.width,
    height: input.height,
    dominantHex: input.dominantHex ?? null,
  });
  if (updated === null) {
    throw new StaleVersionError({
      current: { value: null, version: 0 },
      submitted: { value: { productId: input.productId, clientQueueId: input.clientQueueId } },
      changedBy: 'somebody',
      changedAt: context.at,
    });
  }

  return {
    before: null,
    after: { clientQueueId: updated.clientQueueId, status: updated.status },
    entity: updated,
    entityId: input.productId,
  };
}

const MarkFailedSchema = z
  .object({
    productId: z.uuid(),
    clientQueueId: ClientQueueIdSchema,
    errorMessage: z.string().trim().min(1).max(1_000),
    idempotencyKey: IdempotencyKeySchema,
  })
  .strict();

export type MarkFailedInput = z.infer<typeof MarkFailedSchema>;

export const markMediaUploadFailedAction = defineAction<MarkFailedInput, MediaUploadRow>({
  id: 'mediaUpload.markFailed',
  capability: 'media.write',
  guarded: false,
  reasonRequired: false,
  studio: true,
  undoable: false,
  auditEntity: 'Product',
  versioned: false,
  schema: MarkFailedSchema,
  handler: markFailedHandler,
});

async function markFailedHandler(
  context: ActionContext,
  tx: Tx,
  input: MarkFailedInput,
): Promise<{ before: unknown; after: unknown; entity: MediaUploadRow; entityId: string }> {
  const owner = await readProductMediaOwner(tx, input.productId);
  if (owner === null) {
    throw new StaleVersionError({
      current: { value: null, version: 0 },
      submitted: { value: { productId: input.productId } },
      changedBy: 'somebody',
      changedAt: context.at,
    });
  }

  // FAILED is retryable and NEVER clears the row or the queue (35e §2.3). Located by the full key.
  const updated = await markMediaUploadFailed(tx, {
    productId: input.productId,
    clientQueueId: input.clientQueueId,
    errorMessage: input.errorMessage,
  });
  if (updated === null) {
    throw new StaleVersionError({
      current: { value: null, version: 0 },
      submitted: { value: { productId: input.productId, clientQueueId: input.clientQueueId } },
      changedBy: 'somebody',
      changedAt: context.at,
    });
  }

  return {
    before: null,
    after: { clientQueueId: updated.clientQueueId, status: updated.status },
    entity: updated,
    entityId: input.productId,
  };
}
