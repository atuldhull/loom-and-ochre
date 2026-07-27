import { productBlockRepository } from '@repo/db/repositories/product-block';
import { ContentProductBlockCaption, ContentProductCommerce } from '@repo/ui';

/**
 * The streamed dynamic hole of a `/pages/*` productBlock (phase 12D §2.3). PRD §18.5 R-1 is
 * absolute: price and availability are NEVER baked into a statically cached fragment. The route
 * is `force-dynamic` and this read is NOT wrapped in `unstable_cache`, so it runs LIVE on every
 * request — a Piece can sell in the next forty seconds, and a cached "Available" on a sold one
 * is NN-04-adjacent, which this boundary exists to prevent. It stays inside `<Suspense>` so the
 * shell (title + image) streams first and this value fills a height-reserved hole (R-3).
 *
 * A deleted / unpublished / missing Product degrades to a quiet caption — never a 500 (AC 4).
 */
export async function ProductBlockCommerce({ productId }: { readonly productId: string }) {
  const commerce = await productBlockRepository.getCommerce(productId);
  if (commerce === null) return <ContentProductBlockCaption />;
  return (
    <ContentProductCommerce
      price={commerce.price}
      badge={commerce.badge}
      isSold={commerce.isSold}
      availabilityType={commerce.availabilityType}
    />
  );
}
