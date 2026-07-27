import { dbUnpooled, pools } from '@repo/db';
import { createArtisanRepository, artisanRepository } from '@repo/db/repositories/artisan';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * Phase 10a §2.2 — `getArtisanCard()`: the Setting-backed maker-module read (Sanity is
 * phase 12's; the call sites will not change). Mutating checks run inside a rolled-back
 * transaction so the seeded live rows are never disturbed.
 */

const ROLLBACK = new Error('ROLLBACK');

async function inRollbackTx(
  run: (tx: Parameters<Parameters<typeof dbUnpooled.transaction>[0]>[0]) => Promise<void>,
): Promise<void> {
  await dbUnpooled
    .transaction(async (tx) => {
      await run(tx);
      throw ROLLBACK;
    })
    .catch((error: unknown) => {
      if (error !== ROLLBACK) throw error;
    });
}

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

describe('getArtisanCard', () => {
  it('given the seeded Settings and portrait, when read, then the full card resolves', async () => {
    const card = await artisanRepository.getArtisanCard();
    expect(card).not.toBeNull();
    expect(card?.name).toBe('Aarti');
    expect(card?.town).toBe('Kangra Valley, Himachal Pradesh');
    expect(card?.yearsPractising).toBe(14);
    expect(card?.oneLine.length).toBeGreaterThan(10);
    expect(card?.portrait.cloudinaryPublicId).toBe('loom-and-ochre/seed/artisan/portrait');
    expect(card?.portrait.altText.length).toBeGreaterThanOrEqual(10);
  });

  it('given ANY one artisan Setting soft-deleted, when read, then null — the module does not render (§2.2)', async () => {
    await inRollbackTx(async (tx) => {
      await tx.execute(
        sql`UPDATE "Setting" SET "deletedAt" = now() WHERE "key" = 'artisanName' AND "scope" = 'GLOBAL'`,
      );
      const card = await createArtisanRepository(tx).getArtisanCard();
      expect(card).toBeNull();
    });
    // Restored by the rollback: the live read still resolves.
    expect(await artisanRepository.getArtisanCard()).not.toBeNull();
  });

  it('given a soft-deleted portrait Media row, when read, then null (DM-04 — a deleted row is invisible)', async () => {
    await inRollbackTx(async (tx) => {
      await tx.execute(
        sql`UPDATE "Media" SET "deletedAt" = now()
            WHERE "cloudinaryPublicId" = 'loom-and-ochre/seed/artisan/portrait'`,
      );
      expect(await createArtisanRepository(tx).getArtisanCard()).toBeNull();
    });
  });

  it('given a mistyped years value, when read, then null — mistyped reads as missing (most reversible)', async () => {
    await inRollbackTx(async (tx) => {
      await tx.execute(
        sql`UPDATE "Setting" SET "valueJson" = '"fourteen"'::jsonb
            WHERE "key" = 'artisanYearsPractising' AND "scope" = 'GLOBAL'`,
      );
      expect(await createArtisanRepository(tx).getArtisanCard()).toBeNull();
    });
  });
});
