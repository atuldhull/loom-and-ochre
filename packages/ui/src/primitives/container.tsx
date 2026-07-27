import type { ElementType, ReactNode } from 'react';

import { cn } from '../cn';

/**
 * Container — canon §9.5.
 *
 * The four widths, and the `page.padding` scalar that goes with every one of them. `prose` (680px)
 * is what structurally enforces the ≤68ch measure on the journal, the maker story and every
 * `/pages/*` (FR-DS-011) — a measure cap is a container, not a discipline.
 */
export type ContainerWidth = 'prose' | 'content' | 'wide' | 'bleed';

export const CONTAINER_WIDTHS: readonly ContainerWidth[] = ['prose', 'content', 'wide', 'bleed'];

const WIDTH_CLASS: Readonly<Record<ContainerWidth, string>> = {
  prose: 'ui-container--prose',
  content: 'ui-container--content',
  wide: 'ui-container--wide',
  bleed: 'ui-container--bleed',
};

export function Container({
  width = 'content',
  as: Component = 'div',
  className,
  children,
}: {
  width?: ContainerWidth;
  as?: ElementType;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Component className={cn('ui-container', WIDTH_CLASS[width], className)}>{children}</Component>
  );
}
