import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { pools } from '@repo/db';
import {
  createProductBlockRepository,
  type ProductBlockShell,
} from '@repo/db/repositories/product-block';
import {
  ContentProductBlock,
  ContentProductBlockCaption,
  ContentProductCommerce,
  ContentProductCommerceSkeleton,
} from '@repo/ui';
import { sql } from 'drizzle-orm';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, describe, expect, it } from 'vitest';

import { inRollbackTx, makeListingWorld } from '../db/helpers/listing-world';

/**
 * Phase 12D §6 — the `/pages/*` productBlock split (§2.3), proven against the REAL Postgres:
 *
 *  - NO Money value appears in the static branch: `getShell` returns words and a picture
 *    only, and the rendered static shell HTML carries no price string (PRD §18.5 R-1);
 *  - a deleted / DRAFT / missing Product degrades to a quiet caption, never a throw (AC 4);
 *  - the dynamic hole is HEIGHT-RESERVED (R-3): the reserved wrapper is in the static
 *    markup and its CSS carries a `min-height`.
 *
 * The repositories run on the world's rolled-back transaction (the `Executor` seam), so the
 * spec is parallel-safe and leaves no rows behind.
 */

afterAll(async () => {
  await pools.poolUnpooled.end();
  await pools.pool.end();
});

const PRICE_SHAPED = /price|minor|cost|currency|stock|quantity|inventory|availab/i;

function renderStaticShell(shell: ProductBlockShell): string {
  // Exactly what the route's static branch renders: shell + the reserved skeleton hole.
  return renderToStaticMarkup(
    <ContentProductBlock
      href={`/products/${shell.slug}`}
      title={shell.title}
      image={{
        src: `https://res.cloudinary.com/unconfigured/image/upload/${shell.image.cloudinaryPublicId}`,
        alt: shell.image.altText,
        width: shell.image.width,
        height: shell.image.height,
      }}
    >
      <ContentProductCommerceSkeleton />
    </ContentProductBlock>,
  );
}

describe('productBlock repository split (phase 12D §2.3, PRD §18.5 R-1)', () => {
  it('given a PUBLISHED Product, when getShell reads it, then NO Money value is in the static branch', async () => {
    await inRollbackTx(async (tx) => {
      const world = await makeListingWorld(tx, [{ key: 'block-static', priceMinor: 840000n }]);
      const repo = createProductBlockRepository(tx);
      const productId = world.productIdByKey.get('block-static');
      if (productId === undefined) throw new Error('fixture product missing');

      const shell = await repo.getShell(productId);
      expect(shell).not.toBeNull();
      if (shell === null) return;

      // The static half is words and a picture ONLY — its key set carries nothing
      // price-, stock- or availability-shaped, at any depth.
      expect(Object.keys(shell).sort()).toEqual(['image', 'slug', 'title']);
      for (const key of Object.keys(shell.image)) {
        expect(key).not.toMatch(PRICE_SHAPED);
      }

      // And the rendered static HTML carries no price string and no ₹ (rupee) glyph.
      const html = renderStaticShell(shell);
      expect(html).toContain(shell.title);
      expect(html).not.toContain('₹');
      expect(html).not.toMatch(/ui-price/);
      expect(html).not.toMatch(/840[,.]?000|8,400/);
    });
  });

  it('given the same Product, when getCommerce reads it, then the price lives ONLY in the dynamic half — and selling the Piece flips it with no rebuild', async () => {
    await inRollbackTx(async (tx) => {
      const world = await makeListingWorld(tx, [{ key: 'block-live', priceMinor: 840000n }]);
      const repo = createProductBlockRepository(tx);
      const productId = world.productIdByKey.get('block-live');
      if (productId === undefined) throw new Error('fixture product missing');

      const before = await repo.getCommerce(productId);
      expect(before).not.toBeNull();
      if (before === null) return;
      expect(before.price).toContain('₹');
      expect(before.isSold).toBe(false);

      // "Sell the Piece in psql, reload without a rebuild: the badge says sold" (AC 3) —
      // the read is live, so the SAME repository call sees the sale immediately.
      await tx.execute(
        sql`UPDATE "Product" SET "availabilityType" = 'SOLD_ARCHIVED' WHERE "id" = ${productId}`,
      );
      const after = await repo.getCommerce(productId);
      expect(after).not.toBeNull();
      if (after === null) return;
      expect(after.isSold).toBe(true);

      // The streamed hole renders the price/badge — this is the ONLY branch that may.
      const html = renderToStaticMarkup(
        <ContentProductCommerce
          price={before.price}
          badge={before.badge}
          isSold={before.isSold}
          availabilityType={before.availabilityType}
        />,
      );
      expect(html).toContain('₹');
    });
  });

  it('given a DRAFT, soft-deleted or missing Product, when read, then both halves return null and the caption renders (AC 4)', async () => {
    await inRollbackTx(async (tx) => {
      const world = await makeListingWorld(tx, [
        { key: 'block-draft', status: 'DRAFT' },
        { key: 'block-gone', softDeleted: true },
      ]);
      const repo = createProductBlockRepository(tx);
      const draftId = world.productIdByKey.get('block-draft');
      const goneId = world.productIdByKey.get('block-gone');
      if (draftId === undefined || goneId === undefined) throw new Error('fixture missing');

      await expect(repo.getShell(draftId)).resolves.toBeNull();
      await expect(repo.getCommerce(draftId)).resolves.toBeNull();
      await expect(repo.getShell(goneId)).resolves.toBeNull();
      await expect(repo.getCommerce(goneId)).resolves.toBeNull();
      // A uuid that matches nothing at all — never a throw, never a 500.
      const missing = '0197a2ce-0000-7000-8000-00000000dead';
      await expect(repo.getShell(missing)).resolves.toBeNull();
      await expect(repo.getCommerce(missing)).resolves.toBeNull();
    });

    const caption = renderToStaticMarkup(<ContentProductBlockCaption />);
    expect(caption).toContain('This piece is no longer available.');
    expect(caption).not.toContain('₹');
  });

  it('given the static shell markup, when rendered, then the dynamic hole is present and height-reserved (R-3)', () => {
    const html = renderToStaticMarkup(
      <ContentProductBlock
        href="/products/example"
        title="Indigo Fields No. 7"
        image={{
          src: 'https://res.cloudinary.com/unconfigured/x.jpg',
          alt: 'A study in indigo.',
          width: 800,
          height: 1000,
        }}
      >
        <ContentProductCommerceSkeleton />
      </ContentProductBlock>,
    );
    // The reserved hole exists in the static markup (skeleton inside), so the streamed
    // values land in already-reserved space and contribute 0 to CLS.
    expect(html).toContain('ui-content-product__commerce');
    expect(html).toContain('ui-content-product__commerce-skeleton');
    // width/height are explicit on the image — the other CLS lever.
    expect(html).toMatch(/width="800"/);
    expect(html).toMatch(/height="1000"/);

    // And the reservation is real: the design system gives the hole a min-height.
    const styles = readFileSync(
      fileURLToPath(new URL('../../packages/ui/src/styles.css', import.meta.url)),
      'utf8',
    );
    const rule = /\.ui-content-product__commerce\s*\{[^}]*min-height:/;
    expect(styles).toMatch(rule);
  });
});
