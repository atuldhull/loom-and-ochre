import { productBlockRepository } from '@repo/db/repositories/product-block';
import {
  ContentProductBlock,
  ContentProductBlockCaption,
  ContentProductCommerceSkeleton,
} from '@repo/ui';
import { Suspense } from 'react';

import { cardMedia } from '../../../../../lib/card-media';
import { ProductBlockCommerce } from './product-block-commerce';

/**
 * A `/pages/*` productBlock (phase 12D §2.3), rendered in TWO parts:
 *
 *  - the STATIC shell — title, image and link — read here; it may ride the page's 24-hour ISR
 *    static HTML (PRD §18.5 R-1 permits words and a picture, just not commerce);
 *  - the STREAMED dynamic hole — price + availability — inside `<Suspense>`, read live per
 *    request by `ProductBlockCommerce`, height-reserved by the skeleton so it cannot shift
 *    layout (R-3).
 *
 * A `productBlock` pointing at a deleted / unpublished / missing Product degrades to a quiet
 * caption — never a broken block, never a 500 (AC 4). Image URLs are built by the Cloudinary
 * adapter through the shared `cardMedia` seam — `ui/` never builds a vendor URL (canon §3).
 */
export async function ProductBlock({ productId }: { readonly productId: string }) {
  const shell = await productBlockRepository.getShell(productId);
  if (shell === null) return <ContentProductBlockCaption />;
  const image = cardMedia(shell.image);
  return (
    <ContentProductBlock
      href={`/products/${shell.slug}`}
      title={shell.title}
      // `null` when the DAM is unconfigured — the ImageFrame motif is the block (15e).
      image={image}
    >
      <Suspense fallback={<ContentProductCommerceSkeleton />}>
        <ProductBlockCommerce productId={productId} />
      </Suspense>
    </ContentProductBlock>
  );
}
