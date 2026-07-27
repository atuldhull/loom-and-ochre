import Link from 'next/link';
import type { AvailabilityType, ProductStatus } from '@repo/core';

import { listConsoleProducts, type ConsoleProductRow } from '../../../server/product-list';

/**
 * `/products` — the Console products list (phase 35f §2.1).
 *
 * Phase 34 stubbed this route as `<ConsolePlaceholder destination="Products" />` and said phases
 * 35 onward replace the body, not the route. **This replaces the body and keeps the route**, inside the
 * `(console)` group so it keeps the shell (ADM-148). It is the MINIMUM that makes the editor
 * reachable — thumbnail · title · status · availability · price, and an "Add a piece" button. The
 * full PAGE-ADM-07 (filters, saved views, sorting, bulk edit) is in NO phase's scope and is flagged
 * unassigned in the report; it is deliberately not half-built here.
 *
 * A server component: it reads on the server (inside the gated layout) and renders. There is no
 * price input, no publish/archive/delete control, no bulk action — none of those belong to 35f.
 */

export const dynamic = 'force-dynamic';

const STATUS_LABEL: Record<ProductStatus, string> = {
  DRAFT: 'Draft',
  SCHEDULED: 'Scheduled',
  PUBLISHED: 'Live',
  ARCHIVED: 'Archived',
};

const AVAILABILITY_LABEL: Record<AvailabilityType, string> = {
  ONE_OF_A_KIND: 'One of a kind',
  LIMITED_STOCK: 'Small batch',
  MADE_TO_ORDER: 'Made to order',
  PRE_ORDER: 'Pre-order',
  SOLD_ARCHIVED: 'Sold',
};

function ProductRow({ product }: { readonly product: ConsoleProductRow }) {
  return (
    <li className="product-list__row">
      <Link className="product-list__link" href={`/products/${product.id}`}>
        <span className="product-list__thumb" data-empty={product.thumbnailUrl === null}>
          {product.thumbnailUrl === null ? (
            <span className="product-list__thumb-placeholder" aria-hidden="true" />
          ) : (
            /* The Console ships no next/image loader; a plain <img> with real human alt text and
               fixed dimensions is the honest thumbnail (no CLS, no layout shift). */
            // eslint-disable-next-line @next/next/no-img-element
            <img
              className="product-list__thumb-img"
              src={product.thumbnailUrl}
              alt={product.thumbnailAlt ?? ''}
              width={64}
              height={64}
            />
          )}
        </span>
        <span className="product-list__body">
          <span className="product-list__title">{product.title}</span>
          <span className="product-list__meta">
            <span className="product-list__status" data-status={product.status}>
              {STATUS_LABEL[product.status]}
            </span>
            <span className="product-list__dot" aria-hidden="true">
              ·
            </span>
            <span className="product-list__availability">
              {AVAILABILITY_LABEL[product.availabilityType]}
            </span>
            <span className="product-list__dot" aria-hidden="true">
              ·
            </span>
            <span className="product-list__price">{product.priceLabel ?? 'No price yet'}</span>
          </span>
        </span>
      </Link>
    </li>
  );
}

export default async function ProductsPage() {
  const products = await listConsoleProducts();

  return (
    <section className="product-list">
      <div className="product-list__head">
        <h1 className="product-list__heading">Products</h1>
        <Link className="console-form__button console-form__button--primary" href="/products/new">
          Add a piece
        </Link>
      </div>

      {products.length === 0 ? (
        <p className="product-list__empty">Nothing here yet. Add your first piece.</p>
      ) : (
        <ul className="product-list__items">
          {products.map((product) => (
            <ProductRow key={product.id} product={product} />
          ))}
        </ul>
      )}

      <p className="product-list__aside">
        Looking for groupings? <Link href="/collections">Collections</Link> live on their own page.
      </p>
    </section>
  );
}
