import type { ElementType, ReactNode } from 'react';

/**
 * VisuallyHidden — the clip-rect utility.
 *
 * **Never `display: none`**, and never `visibility: hidden`: both remove the element from the
 * accessibility tree, which is the exact opposite of what this component is for. The content is
 * invisible to the eye and fully present to a screen reader.
 */
export function VisuallyHidden({
  as: Component = 'span',
  children,
}: {
  as?: ElementType;
  children: ReactNode;
}) {
  return <Component className="ui-visually-hidden">{children}</Component>;
}
