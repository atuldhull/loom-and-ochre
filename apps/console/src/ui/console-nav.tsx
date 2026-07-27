'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  BOTTOM_BAR_DESTINATIONS,
  EMPTY_BADGE,
  MORE_LABEL,
  MORE_SHEET_DESTINATIONS,
  RAIL_DESTINATIONS,
  type BadgeValues,
  type NavDestination,
} from './nav-config';

/**
 * console-nav — the left rail (≥ bp.lg), the five-item bottom bar (< bp.lg) and the full-height
 * More sheet (phase 34a §2.3; PRD §10.2.2, A11Y-ADM-10, ADM-121/124).
 *
 * **The More sheet is a native `<dialog>` opened with `showModal()`**, which is the honest way to
 * get every A11Y-ADM-10 property for free and without a custom trap: focus is trapped, the
 * background is inert (the top layer), `Esc` closes it, and the browser cannot horizontally scroll
 * the page behind it. On close, focus returns to the trigger.
 *
 * **Every badge renders `—` in this sub-phase** (ADM-124: "—" is not "zero", and never `0`). The
 * value is a prop the layout passes in; in 34a it is always absent, so every badge is `—`. 34b
 * fills `badgeValues` from the one dashboard repository — this file computes no count.
 *
 * Hiding a destination is a courtesy, not a gate (ADM-121): the server denies the rest regardless.
 */

function badgeFor(destination: NavDestination, badgeValues: BadgeValues): string | null {
  if (destination.badgeKey === undefined) return null;
  return badgeValues[destination.badgeKey] ?? EMPTY_BADGE;
}

/** One destination link, with its badge and any documented children (Collections under Products). */
function NavLink({
  destination,
  badgeValues,
  currentPath,
  withChildren,
}: {
  readonly destination: NavDestination;
  readonly badgeValues: BadgeValues;
  readonly currentPath: string;
  readonly withChildren: boolean;
}) {
  const badge = badgeFor(destination, badgeValues);
  const isCurrent = currentPath === destination.route;

  return (
    <li className="console-nav__item">
      <Link
        className="console-nav__link"
        href={destination.route}
        aria-current={isCurrent ? 'page' : undefined}
      >
        <span className="console-nav__label">{destination.label}</span>
        {badge !== null && (
          <span className="console-nav__badge" aria-hidden="true">
            {badge}
          </span>
        )}
      </Link>
      {withChildren && destination.children !== undefined && (
        <ul className="console-nav__children">
          {destination.children.map((child) => (
            <li key={child.route} className="console-nav__child">
              <Link
                className="console-nav__link console-nav__link--child"
                href={child.route}
                aria-current={currentPath === child.route ? 'page' : undefined}
              >
                {child.label}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export function ConsoleNav({ badgeValues = {} }: { readonly badgeValues?: BadgeValues }) {
  const currentPath = usePathname();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  const openSheet = useCallback(() => {
    dialogRef.current?.showModal();
    setOpen(true);
  }, []);

  const closeSheet = useCallback(() => {
    dialogRef.current?.close();
  }, []);

  // Native `<dialog>` fires `close` on Esc AND on `.close()`. One handler returns focus to the
  // trigger (A11Y-ADM-10) and clears the expanded state, however the sheet was dismissed.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return undefined;
    const onClose = (): void => {
      setOpen(false);
      triggerRef.current?.focus();
    };
    dialog.addEventListener('close', onClose);
    return () => {
      dialog.removeEventListener('close', onClose);
    };
  }, []);

  return (
    <>
      {/* The persistent left rail — every destination, in §10.2.2 order. Visible ≥ bp.lg (CSS). */}
      <nav className="console-rail" aria-label="Console sections">
        <ul className="console-nav__list">
          {RAIL_DESTINATIONS.map((destination) => (
            <NavLink
              key={destination.route}
              destination={destination}
              badgeValues={badgeValues}
              currentPath={currentPath}
              withChildren
            />
          ))}
        </ul>
      </nav>

      {/* The five-item bottom bar in the thumb zone. Visible < bp.lg (CSS). */}
      <nav className="console-bottombar" aria-label="Primary">
        <ul className="console-bottombar__list">
          {BOTTOM_BAR_DESTINATIONS.map((destination) => {
            const isCurrent = currentPath === destination.route;
            return (
              <li key={destination.route} className="console-bottombar__item">
                <Link
                  className="console-bottombar__link"
                  href={destination.route}
                  aria-current={isCurrent ? 'page' : undefined}
                >
                  {destination.label}
                </Link>
              </li>
            );
          })}
          <li className="console-bottombar__item">
            <button
              ref={triggerRef}
              type="button"
              className="console-bottombar__more"
              aria-haspopup="dialog"
              aria-expanded={open}
              onClick={openSheet}
            >
              {MORE_LABEL}
            </button>
          </li>
        </ul>
      </nav>

      {/* The More sheet: every remaining destination and the (More) rows. `showModal()` traps
          focus, inerts the background and closes on Esc; the close handler restores focus. */}
      <dialog ref={dialogRef} className="console-sheet" aria-label="All sections">
        <div className="console-sheet__head">
          <p className="console-sheet__title">All sections</p>
          <button type="button" className="console-sheet__close" onClick={closeSheet}>
            Close
          </button>
        </div>
        <nav aria-label="All Console sections">
          <ul className="console-nav__list console-sheet__list">
            {MORE_SHEET_DESTINATIONS.map((destination) => (
              <NavLink
                key={destination.route}
                destination={destination}
                badgeValues={badgeValues}
                currentPath={currentPath}
                withChildren
              />
            ))}
          </ul>
        </nav>
      </dialog>
    </>
  );
}
