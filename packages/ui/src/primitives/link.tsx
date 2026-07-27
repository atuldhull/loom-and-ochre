import type { AnchorHTMLAttributes, ReactNode } from 'react';

import { cn } from '../cn';
import { VisuallyHidden } from './visually-hidden';

/**
 * Link — FR-DS-048.
 *
 * "A link that performs an action is a bug; a button that navigates is a bug."
 *
 * `inline` is **underlined at rest, always** — colour alone fails WCAG 1.4.1 for a link inside a
 * block of text. The underline is never removed.
 */
export type LinkVariant = 'inline' | 'standalone' | 'quiet' | 'external';

export const LINK_VARIANTS: readonly LinkVariant[] = ['inline', 'standalone', 'quiet', 'external'];

const VARIANT_CLASS: Readonly<Record<LinkVariant, string>> = {
  inline: 'ui-link--inline',
  standalone: 'ui-link--standalone',
  quiet: 'ui-link--quiet',
  external: 'ui-link--external',
};

export type LinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & {
  href: string;
  variant?: LinkVariant;
  children: ReactNode;
};

export function Link({ href, variant = 'standalone', children, className, ...rest }: LinkProps) {
  const isExternal = variant === 'external';

  return (
    <a
      {...rest}
      href={href}
      className={cn('ui-link', VARIANT_CLASS[variant], className)}
      // We open a new tab in exactly three cases: an external site, a PDF, and a gateway's own
      // page. `rel="noopener"` is not optional on any of them.
      target={isExternal ? '_blank' : rest.target}
      rel={isExternal ? 'noopener' : rest.rel}
    >
      {children}
      {isExternal ? (
        <>
          <svg
            className="ui-link__external-icon"
            viewBox="0 0 12 12"
            width="12"
            height="12"
            aria-hidden="true"
            focusable="false"
          >
            <path
              d="M4.5 1.5h6v6M10.5 1.5 5 7M8 9.5v1h-6.5V4h1"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          {/* The accessible name says so — and it says so only because it is true. */}
          <VisuallyHidden>{' (opens in a new tab)'}</VisuallyHidden>
        </>
      ) : null}
    </a>
  );
}
