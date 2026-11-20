'use client';

import { useEffect, useRef, useState } from 'react';

import { CATEGORY_TREE, categoryHref, leafHref } from '../nav/categories';
import { CloseIcon, MenuIcon, SearchIcon } from './icons';

/**
 * The mobile menu — FR-MOB-002.
 *
 * **A bottom sheet, not a left drawer.** A left drawer puts its items along the top-left, which is
 * the hardest part of a 6.7" screen to reach; a sheet that rises from the bottom puts them in the
 * thumb arc. `100dvh`, never `100vh` (§15.21 — `100vh` is wrong under iOS Safari's collapsing
 * chrome and the last item ends up under the URL bar).
 *
 * It is a **native `<dialog>` opened with `showModal()`**, which is why this component is so short.
 * The platform gives us, for free and correctly: focus moves in (F-1), focus is trapped, everything
 * behind it is inert, Escape closes it, and focus returns to the element that opened it (F-2).
 * A hand-rolled focus trap would be more code and worse.
 *
 * The five L1 Categories expand **in place**, as accordions (`<details>`), never as a second-level
 * slide-in — a drawer stack strands the user two levels deep with no visible way back.
 *
 * Deferred, and flagged: the currency switcher at the foot of the sheet (FR-MOB-002 → phase 26);
 * "Track your order" (the PRD's page inventory defines no guest-tracking route at v1 — only the
 * token-signed `/orders/{signedToken}` — and inventing a slug is forbidden → phase 28).
 */
export function MenuSheet() {
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      // `showModal`, not `show`: `show` is non-modal — no top layer, no inertness, no trap.
      dialog.showModal();

      /**
       * F-1. Measured, not assumed.
       *
       * Left to itself, `showModal()` runs the dialog focusing steps and focuses the first
       * *focusable area* in the dialog — which is the scrolling `.ui-sheet__body` `<div>`, because a
       * scroll container is focusable. Landing a keyboard or screen-reader user on an anonymous
       * `<div>` announces nothing and offers nothing.
       *
       * So we choose the target ourselves. The close button is the honest choice: always present,
       * always focusable, and it means the first thing you land on is the way out.
       */
      closeRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  /**
   * The scrim tap. A click on the backdrop targets the `<dialog>` element itself; a click on
   * anything inside it targets that thing — so this is one comparison, not a hit test.
   *
   * It is attached to the node rather than passed as an `onClick` prop because a `<dialog>` is not
   * an interactive element in the a11y tree, and a click handler on a non-interactive element is
   * exactly the pattern `jsx-a11y` refuses. The keyboard route out is Escape (native) and the
   * close button — a click listener here adds a third, pointer-only dismissal, and never the only
   * one (WCAG 2.5.7).
   */
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;

    function onClick(event: MouseEvent) {
      if (event.target === dialog) setOpen(false);
    }

    dialog.addEventListener('click', onClick);
    return () => {
      dialog.removeEventListener('click', onClick);
    };
  }, []);

  return (
    <>
      <button
        type="button"
        ref={triggerRef}
        className="ui-header__icon-button"
        aria-label="Menu"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setOpen(true);
        }}
      >
        <MenuIcon />
      </button>

      <dialog
        ref={dialogRef}
        className="ui-sheet"
        aria-label="Menu"
        // Escape fires `cancel`, then `close`. We listen on `close` so that Escape, the × and a
        // scrim tap all land in exactly one place and cannot drift apart.
        onClose={() => {
          setOpen(false);
          // The platform already returns focus to the invoker; we say so explicitly because the
          // invoker is what F-2 names, and a future refactor must not quietly lose it.
          triggerRef.current?.focus();
        }}
      >
        {/*
          `tabIndex={-1}`: this element is `overflow-y: auto`, so Chromium treats it as a
          keyboard-focusable scroll container and gives it a tab stop of its own. That stop is
          meaningless here — it is an anonymous <div> that announces nothing — so we take it out of
          the sequential order. Nothing is stranded: every child is a link or a <summary>, each
          focusable in its own right and scrolled into view when focused.
        */}
        <div className="ui-sheet__body" tabIndex={-1}>
          <nav className="ui-sheet__nav" aria-label="Main">
            {/* An inert placeholder. There is no search until phase 11, and a search box that does
                nothing when you type into it is a worse lie than a search box that says so. */}
            <div className="ui-sheet__search">
              <SearchIcon />
              <button type="button" className="ui-sheet__search-button" disabled>
                Search the shop
              </button>
              <span className="ui-sheet__search-reason">
                Not open yet — search goes live shortly.
              </span>
            </div>

            <h2 className="ui-sheet__heading">Shop</h2>
            <ul className="ui-sheet__list">
              {CATEGORY_TREE.map((l1) => (
                <li key={l1.slug}>
                  <details className="ui-sheet__accordion">
                    <summary className="ui-sheet__summary">{l1.label}</summary>
                    <ul className="ui-sheet__leaves">
                      <li>
                        <a className="ui-sheet__leaf" href={categoryHref(l1)}>
                          All {l1.label}
                        </a>
                      </li>
                      {l1.children.map((l2) => (
                        <li key={l2.slug}>
                          <a className="ui-sheet__leaf" href={leafHref(l1, l2)}>
                            {l2.label}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </details>
                </li>
              ))}
            </ul>

            {/* M1 is enquiry-only (RELEASE-PLAN deviation D1): `Collections` (no index route),
                `Commissions` + `Trade` (M4), `Account` + `Wishlist` (M4) all pointed at routes
                that do not exist and are removed. Contact — the one action the whole site turns
                on now — takes their place beside the two real editorial routes. */}
            <ul className="ui-sheet__list">
              <li>
                <a className="ui-sheet__link" href="/journal">
                  Journal
                </a>
              </li>
              <li>
                <a className="ui-sheet__link" href="/studio">
                  The studio
                </a>
              </li>
              <li>
                <a className="ui-sheet__link" href="/pages/events">
                  Exhibitions &amp; events
                </a>
              </li>
              <li>
                <a className="ui-sheet__link" href="/pages/contact">
                  Contact
                </a>
              </li>
            </ul>
          </nav>

          {/* Bottom-right, above the safe-area inset, 44×44 — where the thumb already is.
              Three non-swipe dismissals (this, Escape, the scrim) already satisfy WCAG 2.5.7, so
              swipe-down is deliberately not implemented this phase. Swipe must never be the only
              way out, and here it would be the fourth. */}
          <button
            type="button"
            ref={closeRef}
            className="ui-sheet__close"
            aria-label="Close menu"
            onClick={() => {
              setOpen(false);
            }}
          >
            <CloseIcon />
          </button>
        </div>
      </dialog>
    </>
  );
}
