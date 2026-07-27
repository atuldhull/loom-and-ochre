'use client';

import { useId, useState, type ReactNode } from 'react';

import { cn } from '../cn';

/**
 * `Accordion` — the APG disclosure item the FAQ questions use (phase 12E §2.3; PRD §5.1.25;
 * the `Accordion` of the §5.1.0.4 component inventory).
 *
 *   <h3><button aria-expanded aria-controls>question</button></h3>
 *   <div role="region" aria-labelledby=…>answer</div>
 *
 * Never `role="tab"` (PRD §5.1.25). Enter and Space both operate the header because the
 * header IS a native `<button>` (AC-FAQ-02) — no key handler to get wrong. The panel content
 * arrives as server-rendered `children` and a collapsed panel is the `hidden` attribute, not
 * an absent node and never a fetch — a crawler and a JS-off visitor read every answer in the
 * initial HTML (rule 5 / AC-FAQ-01). This component carries STATE ONLY; the prose never
 * enters the JS chunk.
 *
 * Expanding toggles `hidden` — no motion — so `prefers-reduced-motion` has nothing to reduce.
 */
export function Accordion({
  heading,
  children,
  defaultExpanded = false,
  className,
}: {
  /** The question — plain text; it becomes the button's accessible name. */
  readonly heading: string;
  readonly children: ReactNode;
  /** §5.1.25: the top three most-asked questions arrive expanded. */
  readonly defaultExpanded?: boolean;
  readonly className?: string;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const baseId = useId();
  const headerId = `${baseId}-header`;
  const panelId = `${baseId}-panel`;
  return (
    <div className={cn('ui-accordion', className)}>
      {/* The heading level: h2 is the group, h3 is the question — levels never skip (§2.3). */}
      <h3 className="ui-accordion__heading m-0">
        <button
          type="button"
          id={headerId}
          className="ui-accordion__trigger text-heading-s"
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={() => {
            setExpanded((current) => !current);
          }}
        >
          {heading}
        </button>
      </h3>
      <div
        role="region"
        id={panelId}
        aria-labelledby={headerId}
        hidden={!expanded}
        className="ui-accordion__panel"
      >
        {children}
      </div>
    </div>
  );
}
