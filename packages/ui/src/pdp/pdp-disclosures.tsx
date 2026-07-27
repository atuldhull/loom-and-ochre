'use client';

import { useId, useState, type ReactNode } from 'react';

import { cn } from '../cn';

/**
 * The phase-10a disclosure primitives — the ONE small client file the trust modules add
 * (phase 10a §2.5's escape hatch, taken deliberately: §12.4.2's AC demands a real
 * `<button aria-expanded>`, twice, and a `<details>` summary is not one). The locked copy
 * itself arrives as server-rendered `children`, so these components carry STATE ONLY and
 * the prose never enters the JS chunk.
 */

/**
 * An inline disclosure: the trigger sits INSIDE a sentence (§12.4.2's
 * `[What handmade means here]`), the panel expands in place directly below — never a
 * modal, never a navigation. `line` is the sentence the button follows.
 */
export function InlineDisclosure({
  line,
  label,
  children,
  className,
  lineTestId,
}: {
  readonly line: string;
  readonly label: string;
  readonly children: ReactNode;
  readonly className?: string;
  readonly lineTestId?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  return (
    <div className={cn('ui-inline-disclosure', className)}>
      <p className="m-0 text-body-s text-ink-secondary" data-testid={lineTestId}>
        {line}{' '}
        <button
          type="button"
          className="ui-inline-disclosure__toggle"
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={() => {
            setExpanded((current) => !current);
          }}
        >
          {label}
        </button>
      </p>
      <div id={panelId} hidden={!expanded} className="ui-inline-disclosure__panel">
        {children}
      </div>
    </div>
  );
}

/**
 * A mobile-only accordion (§7.14: care is an accordion, collapsed, below `bp.md`; on
 * desktop the same content is simply visible). The collapse is CSS-scoped to < md, so the
 * toggle button leaves the accessibility tree entirely on desktop (display: none) and the
 * server HTML is identical at every width — no hydration shift, CLS 0.
 */
export function MobileAccordion({
  heading,
  children,
  className,
  defaultExpanded = false,
}: {
  readonly heading: string;
  readonly children: ReactNode;
  readonly className?: string;
  /** Phase 12E (FAQ groups): the first group arrives open below `bp.md`. Default false. */
  readonly defaultExpanded?: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const panelId = useId();
  return (
    <div className={cn('ui-mobile-accordion', className)}>
      {/* ≥ md: the static heading. < md: the h2 wraps the toggle instead (CSS swaps them). */}
      <h2 className="ui-mobile-accordion__static m-0 font-display text-heading-m">{heading}</h2>
      <h2 className="ui-mobile-accordion__heading m-0">
        <button
          type="button"
          className="ui-mobile-accordion__toggle font-display text-heading-m"
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={() => {
            setExpanded((current) => !current);
          }}
        >
          {heading}
        </button>
      </h2>
      <div
        id={panelId}
        data-expanded={expanded ? 'true' : 'false'}
        className="ui-mobile-accordion__panel"
      >
        {children}
      </div>
    </div>
  );
}
