'use client';

import type { Unit } from '@repo/core';
import { useRef, useState } from 'react';

import { cn } from '../cn';
import { VisuallyHidden } from '../primitives/visually-hidden';

/**
 * The cm/in unit toggle (phase 10B §2.2; PRD §7.13.2) — THE only new client component in
 * phase 10. A two-option segmented control, `role="radiogroup"` with `aria-label="Units"`,
 * both targets ≥ 44 × 44 px, arrow keys move between options (roving tabindex), and every
 * change is announced once via `role="status"`.
 *
 * The mechanism is CSS, not re-render: every dimension on the page is server-rendered in
 * BOTH units (`.u-cm` / `.u-in`, stacked in one inline-grid cell so the widest string
 * reserves the column), and this control flips `data-units` on the nearest
 * `[data-units]` scope — one attribute write, one paint, zero layout shift. The choice
 * persists in a first-party `units` cookie (SameSite=Lax, 1 year, NOT httpOnly — this
 * client writes it) that the server reads on the next request, because the PDP renders
 * per-request (`force-dynamic`, the phase-9 mode 10B keeps).
 *
 * The toggle is a presentation preference, never a variant control (§2's rule), and never
 * a mutation — no server action, no fetch.
 */

export const UNIT_ANNOUNCEMENTS: Readonly<Record<Unit, string>> = {
  in: 'Now showing inches.',
  cm: 'Now showing centimetres.',
};

const UNIT_LABELS: Readonly<Record<Unit, string>> = { cm: 'cm', in: 'in' };
const UNITS: readonly Unit[] = ['cm', 'in'];

export function UnitToggle({ initialUnits }: { readonly initialUnits: Unit }) {
  const [units, setUnits] = useState<Unit>(initialUnits);
  const [announcement, setAnnouncement] = useState('');
  const groupRef = useRef<HTMLDivElement | null>(null);

  function apply(next: Unit): void {
    if (next === units) return;
    setUnits(next);
    // One attribute write on the server-rendered scope: every `.u-cm`/`.u-in` pair on the
    // page flips in the same paint, with the column already reserved at the widest string.
    groupRef.current?.closest('[data-units]')?.setAttribute('data-units', next);
    // A presentation preference, remembered for a year (§7.13.2). Not httpOnly by design.
    document.cookie = `units=${next}; path=/; max-age=31536000; samesite=lax`;
    setAnnouncement(UNIT_ANNOUNCEMENTS[next]);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLButtonElement>): void {
    // Radio-group keyboard contract (on each radio, roving tabindex): arrows move AND
    // select; with two options every arrow lands on the other one.
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const next: Unit = units === 'cm' ? 'in' : 'cm';
    apply(next);
    groupRef.current
      ?.querySelector<HTMLButtonElement>(`button[data-units-option='${next}']`)
      ?.focus();
  }

  return (
    <div className="ui-unit-toggle">
      <div
        ref={groupRef}
        className="ui-unit-toggle__group"
        role="radiogroup"
        aria-label="Units"
        data-testid="unit-toggle"
      >
        {UNITS.map((unit) => (
          <button
            key={unit}
            type="button"
            role="radio"
            aria-checked={units === unit}
            tabIndex={units === unit ? 0 : -1}
            className={cn('ui-unit-toggle__option', units === unit && 'is-checked')}
            data-units-option={unit}
            onKeyDown={onKeyDown}
            onClick={() => {
              apply(unit);
            }}
          >
            {UNIT_LABELS[unit]}
          </button>
        ))}
      </div>
      <VisuallyHidden>
        <span role="status">{announcement}</span>
      </VisuallyHidden>
    </div>
  );
}
