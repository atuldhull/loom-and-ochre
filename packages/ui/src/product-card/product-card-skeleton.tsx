/**
 * ProductCardSkeleton — PRD §6.14.2 "Skeleton", phase 07c.
 *
 * The identical 4:5 `surface.sunken` box plus two text bars at the title and price heights —
 * the skeleton occupies the exact space the card will, so the swap costs 0 CLS (UX-001).
 * **No shimmer** (canon §9.4 motion doctrine): the object moves; the interface does not.
 */
export function ProductCardSkeleton() {
  return (
    <div className="ui-product-card" aria-hidden="true">
      <span className="ui-product-card__frame" />
      <span className="ui-product-card__meta">
        <span className="ui-product-card-skeleton__bar ui-product-card-skeleton__bar--title" />
        <span className="ui-product-card-skeleton__bar ui-product-card-skeleton__bar--price" />
      </span>
    </div>
  );
}
