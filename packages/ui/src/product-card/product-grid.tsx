import type { ReactNode } from 'react';

import { cn } from '../cn';

/**
 * ProductGrid — PRD §15.5 / canon §9.5, phase 07c.
 *
 * A `<ul>`: 24 cards are a list of 24 things, and a screen reader should say so. Children are
 * `<li>` items the caller composes (the grid owns columns and gutters, nothing else).
 *
 * Two column maps (§15.5): `default` 2/2/3/3/4-up, `paintings` 2/2/2/3/3-up — and per
 * AMENDMENT-02 the whole launch catalogue is paintings, so every Category PLP passes
 * `paintings`. Gutters 16/20/24 by breakpoint, from the space scale.
 */
export function ProductGrid({
  variant = 'paintings',
  className,
  children,
}: {
  readonly variant?: 'default' | 'paintings';
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <ul
      className={cn(
        'ui-product-grid',
        variant === 'paintings' && 'ui-product-grid--paintings',
        className,
      )}
    >
      {children}
    </ul>
  );
}
