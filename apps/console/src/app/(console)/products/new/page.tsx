import { loadLeafCategories } from '../../../../server/product-categories';

import { NewProductForm } from './new-product-form';

/**
 * `/products/new` — the three-question start (phase 35f §2.2), inside the `(console)` group so it
 * keeps the shell. Phase 34 stubbed this as a placeholder; this replaces the body, keeps the route.
 *
 * A server component loads the leaf-Category picker's data and hands it to the client form. The form
 * submits to `product.create` and lands Aarti in the new DRAFT's editor. Three questions, never
 * forty empty fields — the piece earns its remaining fields in the editor, guided by the checklist.
 */

export const dynamic = 'force-dynamic';

export default async function NewProductPage() {
  const groups = await loadLeafCategories();

  return (
    <section className="new-product-page">
      <h1 className="new-product-page__title">Add a piece</h1>
      <p className="new-product-page__lede">
        Three quick questions to get started. Everything else — photographs, price, the story — you
        add next, and the checklist tells you exactly what is still needed.
      </p>
      <NewProductForm groups={groups} />
    </section>
  );
}
