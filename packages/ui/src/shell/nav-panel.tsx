'use client';

import { useEffect, useId, useRef, useState } from 'react';

import { CATEGORY_TREE, categoryHref, leafHref } from '../nav/categories';
import { ChevronDownIcon } from './icons';

/**
 * The desktop `Shop ▾` disclosure — FR-DS-085, FR-DS-086.
 *
 * **It opens on CLICK. It does not open on hover, and it will not be "enhanced" to.** A
 * hover-opened panel is the WCAG 1.4.13 trap (hoverable / dismissible / persistent) that the PRD
 * rejects by name, and it is unusable on touch — which is 92% of Meera's sessions. There is a
 * permitted hover-intent enhancement in FR-DS-086, conditional on getting three things exactly
 * right; we are not doing it, because a hover-intent panel that is 95% right is worse than no
 * hover-intent panel at all.
 *
 * **Focus is NOT trapped.** This is a disclosure, not a dialog: Escape closes it and returns focus
 * to the trigger; Tab walks the links and then leaves, which also closes it.
 *
 * There is no mega-menu (FR-DS-085), no imagery, and — deferred, not forgotten — no second column
 * carrying the featured Collection's photographic tile: there is no media pipeline and no
 * Collection until phases 8 and 13.
 */
export function NavPanel() {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  /**
   * The three dismissals of WCAG 1.4.13, attached to the container itself rather than passed as JSX
   * props. The container is a plain `<div>` — the interactive element is the `<button>` inside it —
   * so hanging `onKeyDown` / `onBlur` off the div would be exactly the non-native-interactive
   * pattern that `jsx-a11y` (rightly) refuses. Listening on the node is the same behaviour without
   * the lie.
   */
  useEffect(() => {
    const container = containerRef.current;
    if (!open || !container) return undefined;

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setOpen(false);
      // Escape returns focus to the trigger. Tab-out (below) deliberately does not.
      triggerRef.current?.focus();
    }

    function onFocusOut(event: FocusEvent) {
      // Tab moved focus out of the disclosure. Close it — but do NOT steal focus back; the user is
      // on their way somewhere.
      const next = event.relatedTarget;
      if (container && (next === null || !(next instanceof Node) || !container.contains(next))) {
        setOpen(false);
      }
    }

    function onPointerDown(event: PointerEvent) {
      if (container && event.target instanceof Node && !container.contains(event.target)) {
        setOpen(false);
      }
    }

    container.addEventListener('keydown', onKeyDown);
    container.addEventListener('focusout', onFocusOut);
    document.addEventListener('pointerdown', onPointerDown);

    return () => {
      container.removeEventListener('keydown', onKeyDown);
      container.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  return (
    <div className="ui-nav-panel" ref={containerRef}>
      <button
        type="button"
        ref={triggerRef}
        className="ui-nav-panel__trigger"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          setOpen((wasOpen) => !wasOpen);
        }}
      >
        Shop
        <ChevronDownIcon />
      </button>

      {/* Kept out of the DOM when closed: an off-screen panel full of links is nineteen tab stops
          that nobody asked for. */}
      {open ? (
        <div className="ui-nav-panel__panel" id={panelId}>
          <ul className="ui-nav-panel__columns">
            {CATEGORY_TREE.map((l1) => (
              <li key={l1.slug} className="ui-nav-panel__column">
                <a className="ui-nav-panel__l1" href={categoryHref(l1)}>
                  {l1.label}
                </a>
                <ul className="ui-nav-panel__leaves">
                  {l1.children.map((l2) => (
                    <li key={l2.slug}>
                      <a className="ui-nav-panel__l2" href={leafHref(l1, l2)}>
                        {l2.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
