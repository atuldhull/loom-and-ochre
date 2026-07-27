import fs from 'node:fs';
import path from 'node:path';

import { newId } from '@repo/core';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  softDeleteMedia,
  updateMedia,
  uploadMedia,
} from '../../../apps/console/src/actions/media';
import {
  deleteAdminFixtures,
  insertAdminUser,
} from '../../console/helpers/admin-session-fixtures';
import { makeProductFixture } from '../../db/helpers/product-fixture';
import {
  closeAllPools,
  countMedia,
  deleteMediaData,
  fullyAuthedSession,
  insertStagingRow,
  readMedia,
  requestFor,
} from '../helpers/media-fixtures';

/**
 * Phase 35e §6 — `media.upload` / `media.update` / `media.softDelete` against a REAL Postgres, the
 * client stubbed hostile (a direct action call with a forged payload, never a form submit). Proves
 * criteria 1, 3, 4, 8: alt text = title / filename / cloudinaryPublicId is refused INSIDE the
 * action and NO Media row is written; `Media.altText` NOT NULL holds; `media.softDelete` is denied
 * without a step-up (and a forged `steppedUp` changes nothing); a ninth role is a Zod failure; and
 * `media.upload` is the ONE and only path that inserts a `Media` row.
 */

const PRODUCT_TITLE = 'Indigo Fields No. 7';
const VALID_ALT = 'A close view of the indigo dye pooling into the woven cotton canvas.';

let adminUserId: string;
let product: Awaited<ReturnType<typeof makeProductFixture>>;

afterAll(async () => {
  await closeAllPools();
});

beforeEach(async () => {
  adminUserId = await insertAdminUser({ isActive: true });
  product = await makeProductFixture();
});

afterEach(async () => {
  await deleteMediaData(product.ids.productId);
  await product.cleanup();
  await deleteAdminFixtures(adminUserId);
});

/** Seed an UPLOADED staging row for the product and return its uploadId. */
async function seedUploaded(
  overrides: {
    clientQueueId?: string;
    originalFilename?: string;
    cloudinaryPublicId?: string;
    width?: number;
    height?: number;
  } = {},
): Promise<string> {
  return insertStagingRow({
    productId: product.ids.productId,
    clientQueueId: overrides.clientQueueId ?? `q-${newId().slice(0, 8)}`,
    status: 'UPLOADED',
    originalFilename: overrides.originalFilename ?? 'IMG_4021.jpg',
    cloudinaryPublicId: overrides.cloudinaryPublicId ?? `products/${product.ids.productId}/hero`,
    width: overrides.width ?? 3000,
    height: overrides.height ?? 2400,
    dominantHex: '#3A5F8A',
  });
}

describe('media.upload — alt text is validated INSIDE the action (criteria 1, 8)', () => {
  it.each([
    ['the exact title', PRODUCT_TITLE],
    ['the ALL-CAPS title', PRODUCT_TITLE.toUpperCase()],
    ['the extra-spaced title', 'Indigo   Fields    No. 7'],
  ])('given alt text equal to %s, when media.upload runs, then it is refused and NO Media row is written', async (_label, altText) => {
    const uploadId = await seedUploaded();
    const { rawToken } = await fullyAuthedSession(adminUserId);

    const result = await uploadMedia(
      { uploadId, role: 'HERO', altText, idempotencyKey: newId() },
      requestFor(rawToken),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('ALT_TEXT_REJECTED');
    expect(await countMedia(product.ids.productId)).toBe(0);
  });

  it('given alt text equal to the original filename, when media.upload runs, then it is refused', async () => {
    const uploadId = await seedUploaded({ originalFilename: 'studio-hero-final-v2.jpg' });
    const { rawToken } = await fullyAuthedSession(adminUserId);

    const result = await uploadMedia(
      { uploadId, role: 'HERO', altText: 'studio-hero-final-v2.jpg', idempotencyKey: newId() },
      requestFor(rawToken),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('ALT_TEXT_REJECTED');
    expect(await countMedia(product.ids.productId)).toBe(0);
  });

  it('given alt text equal to the cloudinaryPublicId, when media.upload runs, then it is refused', async () => {
    const publicId = `products/${product.ids.productId}/reverse-edges-signature`;
    const uploadId = await seedUploaded({ cloudinaryPublicId: publicId });
    const { rawToken } = await fullyAuthedSession(adminUserId);

    const result = await uploadMedia(
      { uploadId, role: 'HERO', altText: publicId, idempotencyKey: newId() },
      requestFor(rawToken),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('ALT_TEXT_REJECTED');
    expect(await countMedia(product.ids.productId)).toBe(0);
  });

  it('given empty alt text, when media.upload runs, then it is refused and no Media row is written', async () => {
    const uploadId = await seedUploaded();
    const { rawToken } = await fullyAuthedSession(adminUserId);

    const result = await uploadMedia(
      { uploadId, role: 'HERO', altText: '   ', idempotencyKey: newId() },
      requestFor(rawToken),
    );

    // '   ' trims to empty ⇒ min(1) Zod failure. Either way: refused, and NO Media row.
    expect(result.ok).toBe(false);
    expect(await countMedia(product.ids.productId)).toBe(0);
  });
});

describe('media.upload — the happy path and the role enum', () => {
  it('given a real human alt sentence, when media.upload runs, then a Media row appears with a non-null altText and the copied filename', async () => {
    const uploadId = await seedUploaded({ originalFilename: 'DSC_0912.jpg' });
    const { rawToken } = await fullyAuthedSession(adminUserId);

    const result = await uploadMedia(
      { uploadId, role: 'HERO', altText: VALID_ALT, idempotencyKey: newId() },
      requestFor(rawToken),
    );

    expect(result.ok).toBe(true);
    expect(await countMedia(product.ids.productId)).toBe(1);
    if (result.ok) {
      const media = await readMedia(result.entity.id);
      expect(media).not.toBeNull();
      // NN-03: altText is NOT NULL and non-empty, always.
      expect(media?.altText).toBe(VALID_ALT);
      expect(media?.altText.length).toBeGreaterThan(0);
      // The filename is COPIED from the staging row (35e §2.2) so the rule outlives it.
      expect(media?.originalFilename).toBe('DSC_0912.jpg');
    }
  });

  it('given a ninth role value, when media.upload runs, then it is a Zod failure and nothing is written', async () => {
    const uploadId = await seedUploaded();
    const { rawToken } = await fullyAuthedSession(adminUserId);

    const result = await uploadMedia(
      // `BACKGROUND` is not one of the locked eight roles.
      { uploadId, role: 'BACKGROUND', altText: VALID_ALT, idempotencyKey: newId() },
      requestFor(rawToken),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('INVALID_INPUT');
    expect(await countMedia(product.ids.productId)).toBe(0);
  });

  it('given a staging row that is not UPLOADED yet, when media.upload runs, then it is refused MEDIA_UPLOAD_NOT_READY', async () => {
    const uploadId = await insertStagingRow({
      productId: product.ids.productId,
      clientQueueId: `q-${newId().slice(0, 8)}`,
      status: 'PENDING',
      originalFilename: 'pending.jpg',
    });
    const { rawToken } = await fullyAuthedSession(adminUserId);

    const result = await uploadMedia(
      { uploadId, role: 'HERO', altText: VALID_ALT, idempotencyKey: newId() },
      requestFor(rawToken),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('MEDIA_UPLOAD_NOT_READY');
    expect(await countMedia(product.ids.productId)).toBe(0);
  });
});

describe('media.upload — the 49C content re-check runs BEFORE the Media row (UP-6, AC 3 & 5)', () => {
  it('given an over-maxPx staged image (20 000 px), when media.upload runs, then UPLOAD_REJECTED and NO Media row', async () => {
    const uploadId = await seedUploaded({ width: 20_000, height: 3000 });
    const { rawToken } = await fullyAuthedSession(adminUserId);

    const result = await uploadMedia(
      { uploadId, role: 'HERO', altText: VALID_ALT, idempotencyKey: newId() },
      requestFor(rawToken),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('UPLOAD_REJECTED');
      // Honest, specific copy — never a blank error or a stack trace.
      expect(result.message.length).toBeGreaterThan(0);
    }
    expect(await countMedia(product.ids.productId)).toBe(0);
  });

  it('given a decompression bomb under maxPx on both edges (12 000 × 9 000 = 108 MP), when media.upload runs, then UPLOAD_REJECTED and NO Media row', async () => {
    const uploadId = await seedUploaded({ width: 12_000, height: 9_000 });
    const { rawToken } = await fullyAuthedSession(adminUserId);

    const result = await uploadMedia(
      { uploadId, role: 'HERO', altText: VALID_ALT, idempotencyKey: newId() },
      requestFor(rawToken),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('UPLOAD_REJECTED');
    expect(await countMedia(product.ids.productId)).toBe(0);
  });

  it('given a within-bounds staged image, when media.upload runs, then it is accepted and one Media row appears', async () => {
    const uploadId = await seedUploaded({ width: 4000, height: 3000, originalFilename: 'DSC_1.jpg' });
    const { rawToken } = await fullyAuthedSession(adminUserId);

    const result = await uploadMedia(
      { uploadId, role: 'HERO', altText: VALID_ALT, idempotencyKey: newId() },
      requestFor(rawToken),
    );

    expect(result.ok).toBe(true);
    expect(await countMedia(product.ids.productId)).toBe(1);
  });
});

describe('media.update — the same alt-text rule, no way to edit into an invalid state (criterion 1)', () => {
  it('given a live Media row, when media.update sets the alt text to the title, then it is refused and the stored alt is unchanged', async () => {
    const uploadId = await seedUploaded();
    const { rawToken } = await fullyAuthedSession(adminUserId);
    const created = await uploadMedia(
      { uploadId, role: 'HERO', altText: VALID_ALT, idempotencyKey: newId() },
      requestFor(rawToken),
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const result = await updateMedia(
      {
        mediaId: created.entity.id,
        expectedVersion: created.entity.version,
        altText: PRODUCT_TITLE,
        role: 'HERO',
        idempotencyKey: newId(),
      },
      requestFor(rawToken),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('ALT_TEXT_REJECTED');
    const media = await readMedia(created.entity.id);
    expect(media?.altText).toBe(VALID_ALT);
  });
});

describe('media.softDelete — guarded (criterion 3)', () => {
  it('given no fresh DELETION step-up, when media.softDelete runs, then it is denied and the Media row survives — and a forged steppedUp changes nothing', async () => {
    const uploadId = await seedUploaded();
    const { rawToken } = await fullyAuthedSession(adminUserId); // stepUpAt = {} — no DELETION
    const created = await uploadMedia(
      { uploadId, role: 'HERO', altText: VALID_ALT, idempotencyKey: newId() },
      requestFor(rawToken),
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const plain = await softDeleteMedia(
      {
        mediaId: created.entity.id,
        expectedVersion: created.entity.version,
        reason: 'The colour is off in this shot.',
        idempotencyKey: newId(),
      },
      requestFor(rawToken),
    );
    expect(plain.ok).toBe(false);
    if (!plain.ok) expect(plain.code).toBe('STEP_UP_REQUIRED');

    const forged = await softDeleteMedia(
      {
        mediaId: created.entity.id,
        expectedVersion: created.entity.version,
        reason: 'The colour is off in this shot.',
        idempotencyKey: newId(),
        // A forged step-up flag in the payload — the gate reads the SESSION, never this.
        steppedUp: true,
      },
      requestFor(rawToken),
    );
    expect(forged.ok).toBe(false);
    if (!forged.ok) expect(forged.code).toBe('STEP_UP_REQUIRED');

    // Nothing was deleted.
    expect(await countMedia(product.ids.productId)).toBe(1);
  });

  it('given a fresh DELETION step-up, when media.softDelete removes the only HERO, then it is allowed (the publish gate refuses the PUBLISH, not this delete)', async () => {
    const uploadId = await seedUploaded();
    const upSession = await fullyAuthedSession(adminUserId, { DELETION: new Date().toISOString() });
    const created = await uploadMedia(
      { uploadId, role: 'HERO', altText: VALID_ALT, idempotencyKey: newId() },
      requestFor(upSession.rawToken),
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const result = await softDeleteMedia(
      {
        mediaId: created.entity.id,
        expectedVersion: created.entity.version,
        reason: 'Re-shooting the hero larger.',
        idempotencyKey: newId(),
      },
      requestFor(upSession.rawToken),
    );

    expect(result.ok).toBe(true);
    expect(await countMedia(product.ids.productId)).toBe(0);
    // Soft, not hard: the row is still there, marked deleted.
    const media = await readMedia(created.entity.id);
    expect(media?.deletedAt).not.toBeNull();
  });
});

describe('media.upload is the ONLY path that inserts a Media row (criterion 4)', () => {
  it('given the console source tree, when scanned for a Media insert, then there is exactly ONE call site', () => {
    const roots = ['actions', 'app', 'jobs'].map((dir) =>
      path.resolve(import.meta.dirname, '../../../apps/console/src', dir),
    );

    const callSites: string[] = [];
    for (const root of roots) {
      for (const file of walkTs(root)) {
        const source = fs.readFileSync(file, 'utf8');
        // `insertMediaRow(` is the CALL (the import line is `insertMediaRow,` with no paren).
        if (source.includes('insertMediaRow(')) callSites.push(file);
        // No hand-rolled Media insert may bypass the repository, anywhere in these trees.
        expect(source).not.toMatch(/INSERT\s+INTO\s+"Media"/i);
      }
    }

    expect(callSites).toHaveLength(1);
    expect(callSites[0]?.replace(/\\/g, '/')).toMatch(/apps\/console\/src\/actions\/media\.ts$/);
  });
});

/** Every `.ts` file under `dir` (recursively), excluding specs. */
function walkTs(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkTs(full));
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) out.push(full);
  }
  return out;
}
