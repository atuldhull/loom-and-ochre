import type { ReactNode } from 'react';

import { cn } from '../cn';

/**
 * Badge — FR-DS-062. **The vocabulary is closed.**
 *
 * There is no `new`, no `sale`, no `bestseller`, no `trending`, no `almost-gone`, no `only-x-left`
 * (FR-DS-063). Not as a variant, not as a Sanity field, not as a Tag. "New arrivals" is a
 * Collection — an editorial act by Aarti, not an automatic flag. Scarcity is stated, never staged
 * (NN-02): the one-of-one badge is parchment, quietly, because its quietness is the point.
 *
 * FR-DS-062's second table also lists `Studio Mode` and `Preview`. Those are admin-origin chrome,
 * not storefront badges. They are deliberately NOT in this union.
 */
export type BadgeVariant =
  | 'one-of-one'
  | 'edition'
  | 'small-batch'
  | 'made-to-order'
  | 'pre-order'
  | 'sold'
  | 'verified-purchase'
  | 'gift-ready';

/** The whole storefront set. Eight. A ninth is a canon change, not a component change. */
export const BADGE_VARIANTS: readonly BadgeVariant[] = [
  'one-of-one',
  'edition',
  'small-batch',
  'made-to-order',
  'pre-order',
  'sold',
  'verified-purchase',
  'gift-ready',
];

const VARIANT_CLASS: Readonly<Record<BadgeVariant, string>> = {
  // surface.raised fill, ink.primary text — the default for every availability badge.
  'one-of-one': 'ui-badge--quiet',
  edition: 'ui-badge--quiet',
  'small-batch': 'ui-badge--quiet',
  'made-to-order': 'ui-badge--quiet',
  'pre-order': 'ui-badge--quiet',
  'gift-ready': 'ui-badge--quiet',
  // status.sold fill, ink.inverse text. Graphite, never red, never a stamp (FR-DS-004).
  sold: 'ui-badge--sold',
  // surface.raised fill, status.success text.
  'verified-purchase': 'ui-badge--verified',
};

/**
 * `children` is the DOM text and it is written in **sentence case**, never SHOUTED IN CAPS.
 * The uppercase rendering comes from `text-transform` in CSS and nowhere else
 * (FR-DS-013), so the accessible name and the copy-paste result stay readable.
 */
export function Badge({ variant, children }: { variant: BadgeVariant; children: ReactNode }) {
  return <span className={cn('ui-badge', VARIANT_CLASS[variant])}>{children}</span>;
}
