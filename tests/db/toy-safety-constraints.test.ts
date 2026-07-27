import { newId } from '@repo/core';
import { pools } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';

import { makeProductFixture } from './helpers/product-fixture';

/**
 * Phase 35a acceptance (§5, criteria 4, 5, 6, 9): the named DB CHECKs on "ProductToySafety",
 * the tightened "Media"."altText" floor and "Media"."originalFilename" — proven against the
 * REAL database with the app switched off (DM-07). Each refusal asserts the POSTGRES
 * constraint NAME, never a generic JS throw (the names are an API the later sub-phases lean on).
 *
 * Enum values are SCREAMING_SNAKE_CASE (canon §4 beats PRD §6.10.2's kebab-case).
 *
 * Parallel-safe by construction: every test mints its own Product via makeProductFixture
 * (uuid-suffixed) and its own ProductToySafety row (productId is the PK), and cleans up. No
 * TRUNCATE.
 */

async function query<Row>(text: string, params: unknown[] = []): Promise<Row[]> {
  const result = await pools.poolUnpooled.query(text, params);
  return result.rows as Row[];
}

/** Runs a statement Postgres must refuse, and asserts WHICH constraint refused it, by name. */
async function expectRefusedBy(constraintName: string, text: string, params: unknown[] = []) {
  let caught: { constraint?: string; message?: string } | undefined;
  try {
    await pools.poolUnpooled.query(text, params);
  } catch (error) {
    caught = error as { constraint?: string; message?: string };
  }
  expect(caught, `expected Postgres to refuse via ${constraintName}`).toBeDefined();
  expect(caught?.constraint, caught?.message).toBe(constraintName);
}

const INSERT_TOY_SAFETY = `
  INSERT INTO "ProductToySafety" (
    "productId", "ageSuitabilityMonths", "hasLoosePartsDeclaration",
    "fillMaterial", "eyeType", "certificationDecision", "certificateReference",
    "certificateMediaId", "decisionReason"
  ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`;

async function cleanupToySafety(productId: string) {
  await query(`DELETE FROM "ProductToySafety" WHERE "productId" = $1`, [productId]);
}

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('safety-plastic eyes need age >= 36 (criterion 4 — PRD §6.10.2, chk_product_toy_safety_plastic_eyes_need_age)', () => {
  it('given eyeType SAFETY_PLASTIC, when ageSuitabilityMonths is 18 it is refused by name — and a NULL age is NOT a pass either', async () => {
    const fixture = await makeProductFixture();
    const { productId } = fixture.ids;
    try {
      // 18 months is below the 36-month floor.
      await expectRefusedBy('chk_product_toy_safety_plastic_eyes_need_age', INSERT_TOY_SAFETY, [
        productId,
        18,
        true,
        null,
        'SAFETY_PLASTIC',
        null,
        null,
        null,
        null,
      ]);
      // A NULL age is not "safe" — it must not pass the safety-plastic gate.
      await expectRefusedBy('chk_product_toy_safety_plastic_eyes_need_age', INSERT_TOY_SAFETY, [
        productId,
        null,
        true,
        null,
        'SAFETY_PLASTIC',
        null,
        null,
        null,
        null,
      ]);
      // The must-succeed corner: SAFETY_PLASTIC with age exactly 36 is accepted.
      await query(INSERT_TOY_SAFETY, [
        productId,
        36,
        true,
        null,
        'SAFETY_PLASTIC',
        null,
        null,
        null,
        null,
      ]);
      const rows = await query<{ ageSuitabilityMonths: number }>(
        `SELECT "ageSuitabilityMonths" FROM "ProductToySafety" WHERE "productId" = $1`,
        [productId],
      );
      expect(rows[0]?.ageSuitabilityMonths).toBe(36);
    } finally {
      await cleanupToySafety(productId);
      await fixture.cleanup();
    }
  });

  it('given the closed fillMaterial / eyeType domains, when an off-list value is written, then each is refused by name', async () => {
    const fixture = await makeProductFixture();
    const { productId } = fixture.ids;
    try {
      await expectRefusedBy('chk_product_toy_safety_fill_material', INSERT_TOY_SAFETY, [
        productId,
        null,
        true,
        'kapok', // not in the SCREAMING_SNAKE_CASE domain
        null,
        null,
        null,
        null,
        null,
      ]);
      await expectRefusedBy('chk_product_toy_safety_eye_type', INSERT_TOY_SAFETY, [
        productId,
        null,
        true,
        null,
        'glass', // not in the domain
        null,
        null,
        null,
        null,
      ]);
    } finally {
      await cleanupToySafety(productId);
      await fixture.cleanup();
    }
  });
});

describe('the certification decision needs its evidence (criterion 5 — OQ-15)', () => {
  it('given CERTIFIED with neither a reference nor a certificate Media, when written, then chk_product_toy_safety_certified_needs_evidence refuses it', async () => {
    const fixture = await makeProductFixture();
    const { productId } = fixture.ids;
    try {
      await expectRefusedBy('chk_product_toy_safety_certified_needs_evidence', INSERT_TOY_SAFETY, [
        productId,
        48,
        true,
        null,
        null,
        'CERTIFIED',
        null, // no reference
        null, // no media
        null,
      ]);
      // A non-empty reference satisfies it.
      await query(INSERT_TOY_SAFETY, [
        productId,
        48,
        true,
        null,
        null,
        'CERTIFIED',
        'IS 9873:Part 3 · cert 2026-0142',
        null,
        null,
      ]);
      const rows = await query<{ certificationDecision: string }>(
        `SELECT "certificationDecision" FROM "ProductToySafety" WHERE "productId" = $1`,
        [productId],
      );
      expect(rows[0]?.certificationDecision).toBe('CERTIFIED');
    } finally {
      await cleanupToySafety(productId);
      await fixture.cleanup();
    }
  });

  it('given NOT_CERTIFIED_INDIA_ONLY with a blank decisionReason, when written, then chk_product_toy_safety_not_certified_needs_reason refuses it', async () => {
    const fixture = await makeProductFixture();
    const { productId } = fixture.ids;
    try {
      await expectRefusedBy(
        'chk_product_toy_safety_not_certified_needs_reason',
        INSERT_TOY_SAFETY,
        [productId, 48, true, null, null, 'NOT_CERTIFIED_INDIA_ONLY', null, null, '   '],
      );
      // A real reason satisfies it (OQ-15 stays open — this only records Aarti's decision).
      await query(INSERT_TOY_SAFETY, [
        productId,
        48,
        true,
        null,
        null,
        'NOT_CERTIFIED_INDIA_ONLY',
        null,
        null,
        'Not certified to a formal toy-safety standard; sold within India only.',
      ]);
      const rows = await query<{ decisionReason: string }>(
        `SELECT "decisionReason" FROM "ProductToySafety" WHERE "productId" = $1`,
        [productId],
      );
      expect(rows[0]?.decisionReason?.length ?? 0).toBeGreaterThan(0);
    } finally {
      await cleanupToySafety(productId);
      await fixture.cleanup();
    }
  });
});

describe('the tiny-rattle-bear publish-refusal shape (criterion 6)', () => {
  it('given a toy declared only for loose parts, when its ProductToySafety row is written, then it saves with a NULL age, NULL certification decision, NULL fill/eye and zero Media — the exact broken shape the 35c gate must refuse', async () => {
    // AMENDMENT-02 is paintings-first: there is NO toy Product in the seed, so the canonical
    // `tiny-rattle-bear` fixture is built HERE (test-local) rather than read from the seed.
    const fixture = await makeProductFixture();
    const { productId } = fixture.ids;
    try {
      await query(INSERT_TOY_SAFETY, [productId, null, true, null, null, null, null, null, null]);
      const rows = await query<{
        hasLoosePartsDeclaration: boolean;
        ageSuitabilityMonths: number | null;
        certificationDecision: string | null;
        fillMaterial: string | null;
        eyeType: string | null;
      }>(
        `SELECT "hasLoosePartsDeclaration", "ageSuitabilityMonths", "certificationDecision", "fillMaterial", "eyeType"
           FROM "ProductToySafety" WHERE "productId" = $1`,
        [productId],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.hasLoosePartsDeclaration).toBe(true);
      expect(rows[0]?.ageSuitabilityMonths).toBeNull();
      expect(rows[0]?.certificationDecision).toBeNull();
      expect(rows[0]?.fillMaterial).toBeNull();
      expect(rows[0]?.eyeType).toBeNull();
      // Zero Media rows — the 35c publish gate refuses it for a missing HERO, among others.
      const media = await query<{ count: string }>(
        `SELECT count(*) AS count FROM "Media" WHERE "ownerType" = 'PRODUCT' AND "ownerId" = $1`,
        [productId],
      );
      expect(media[0]?.count).toBe('0');
    } finally {
      await cleanupToySafety(productId);
      await fixture.cleanup();
    }
  });
});

describe('Media altText floor and originalFilename (criterion 9 — ADM-095, §2.5)', () => {
  const INSERT_MEDIA = `
    INSERT INTO "Media" ("id", "cloudinaryPublicId", "ownerType", "ownerId", "role", "altText", "width", "height", "position", "isVideo")
    VALUES ($1, $2, 'PRODUCT', $3, 'HERO', $4, 2400, 3600, 1, false)`;

  it('given Media, when altText is a 14-character string it is refused by chk_media_alt_text_min_length — and a 15-plus-character sentence is accepted', async () => {
    const fixture = await makeProductFixture();
    const mediaId = newId();
    try {
      // 14 characters after trim — one short of the ADM-095 floor.
      await expectRefusedBy('chk_media_alt_text_min_length', INSERT_MEDIA, [
        newId(),
        `products/rattle-${fixture.suffix}`,
        fixture.ids.productId,
        'Red bear rattl', // 14 chars
      ]);
      await query(INSERT_MEDIA, [
        mediaId,
        `products/rattle-${fixture.suffix}`,
        fixture.ids.productId,
        'A red crocheted bear rattle on a pale wooden shelf.',
      ]);
      // originalFilename was never written ⇒ it reads NULL (§2.5 — never backfilled with a guess).
      const rows = await query<{ originalFilename: string | null }>(
        `SELECT "originalFilename" FROM "Media" WHERE "id" = $1`,
        [mediaId],
      );
      expect(rows[0]?.originalFilename).toBeNull();
    } finally {
      await query(`DELETE FROM "Media" WHERE "id" = $1`, [mediaId]);
      await fixture.cleanup();
    }
  });

  it('given every pre-existing (seeded) Media row, then none violates the 15-char floor and every one has a NULL originalFilename (nothing backfilled)', async () => {
    const bad = await query<{ count: string }>(
      `SELECT count(*) AS count FROM "Media" WHERE length(trim("altText")) < 15`,
    );
    expect(bad[0]?.count).toBe('0');
    const named = await query<{ count: string }>(
      `SELECT count(*) AS count FROM "Media" WHERE "originalFilename" IS NOT NULL`,
    );
    expect(named[0]?.count).toBe('0');
  });
});
