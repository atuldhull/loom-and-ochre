import { Container, ProductCardSkeleton, ProductGrid } from '@repo/ui';

/**
 * The PLP loading state (phase 07c §2.7): a full page of §2.3 skeletons in the same grid, so
 * the swap to real cards costs 0 CLS. No shimmer, no spinner (canon §9.4).
 *
 * Phase 7D unhooked this from the routes: streamed Suspense hid the real grid from JS-off
 * visitors, and the zero-JS baseline won. NOT dead code — 7E's client-side filter
 * application renders it during transitions. Do not delete.
 */
const PAGE_SIZE = 24;

export function ListingSkeleton() {
  return (
    <Container width="content" className="flex flex-col gap-6 py-8">
      <div aria-hidden="true" className="h-6 w-1/4 bg-surface-sunken" />
      <div aria-hidden="true" className="h-12 w-1/3 bg-surface-sunken" />
      <ProductGrid variant="paintings">
        {Array.from({ length: PAGE_SIZE }, (_, index) => (
          <li key={index}>
            <ProductCardSkeleton />
          </li>
        ))}
      </ProductGrid>
    </Container>
  );
}
