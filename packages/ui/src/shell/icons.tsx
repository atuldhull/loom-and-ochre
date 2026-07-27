/**
 * The shell's icons. §13.9: one stroke weight, `currentColor`, never a CSS background image (so
 * they survive Forced Colors Mode), always `aria-hidden` — the accessible name lives on the
 * control, not on the glyph.
 *
 * These are not a primitive. There are exactly seven primitives (§2.2) and an icon set is not one
 * of them; this is a private module of the shell.
 */
import type { ReactNode } from 'react';

const COMMON = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

function Svg({ children, size = 24 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      className="ui-icon"
    >
      {children}
    </svg>
  );
}

export function MenuIcon() {
  return (
    <Svg>
      <path d="M3.5 7h17M3.5 12h17M3.5 17h17" {...COMMON} />
    </Svg>
  );
}

export function CloseIcon() {
  return (
    <Svg>
      <path d="M5.5 5.5l13 13M18.5 5.5l-13 13" {...COMMON} />
    </Svg>
  );
}

export function SearchIcon() {
  return (
    <Svg>
      <circle cx="10.5" cy="10.5" r="6" {...COMMON} />
      <path d="M15 15l4.5 4.5" {...COMMON} />
    </Svg>
  );
}

// CartIcon and WishlistIcon were removed in M1 (RELEASE-PLAN deviation D1): the header no longer
// carries a cart or wishlist affordance because neither route exists (phases 17 / 41). They come
// back with their icons when their phases ship.

export function ChevronDownIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      width={16}
      height={16}
      aria-hidden="true"
      focusable="false"
      className="ui-icon ui-icon--chevron"
    >
      <path d="M3.5 6l4.5 4.5L12.5 6" {...COMMON} />
    </svg>
  );
}
