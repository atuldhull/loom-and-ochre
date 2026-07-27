'use client';

import type { Money } from '@repo/core';
import { formatMoney, subtract } from '@repo/core';
import { useState } from 'react';

import { cn } from '../cn';
import { contactHref } from '../enquiry/enquiry-cta';
import type { BuyBoxAxis, BuyBoxVariantSnapshot, VariantAxisName } from './buy-box-model';

/**
 * The variant selector (phase 9c §2.1; PRD §7.7.2, §7.7.3). Segmented buttons for
 * `size` / `frame` / `yarn-weight`; swatch chips (≥ 44 px, the colour NAME always visible —
 * WCAG 1.4.1) for `colour`. The four axis names are a closed list — no others.
 *
 * §7.7.3 — "unavailable" is TWO different states, and neither is hidden:
 *  - OUT OF STOCK (the variant exists, `available = 0`): focusable and SELECTABLE — not
 *    `disabled`, not `aria-disabled`. Selecting it switches the buy box into the notify
 *    state (§7.8 row 7) — the intent is captured, never blocked (AC-PDP-17).
 *  - DOES NOT EXIST (no variant for the combination): shown, `aria-disabled="true"`,
 *    focusable; activating renders the quiet §7.7.3 line and selects nothing.
 *
 * The swatch chip's photo crop (§7.7.2: "a real photo crop of the actual paint") has NO
 * data source yet — `PdpVariantView` carries no per-variant Media and no seeded variant has
 * a `colour` axis. The name-always-visible chip renders without imagery; flagged in the 9c
 * report rather than inventing a hex square ("a hex square for a hand-dyed yarn is a lie").
 */

/** §7.7.3's inline explanation, parameterised from the PRD's "I don't make Plum in Large." */
export const NOT_MADE_LINE = "I don't make {value} in {context}.";
export const NOT_MADE_CTA = 'Commission one?';

type ChipState =
  | { readonly kind: 'available' | 'sold-out'; readonly target: BuyBoxVariantSnapshot }
  | { readonly kind: 'not-made'; readonly context: string | null };

function optionsOfSelected(
  snapshots: readonly BuyBoxVariantSnapshot[],
  selectedVariantSlug: string | null,
): Readonly<Partial<Record<VariantAxisName, string>>> {
  const selected = snapshots.find((snapshot) => snapshot.variantSlug === selectedVariantSlug);
  return selected?.options ?? {};
}

/**
 * FR-PDP-014's spirit for an ambiguous pick (nothing else selected yet): the cheapest
 * AVAILABLE match wins, else the cheapest match — the same order the server preselects in.
 */
function pickTarget(matches: readonly BuyBoxVariantSnapshot[]): BuyBoxVariantSnapshot {
  const byPrice = [...matches].sort((a, b) =>
    a.price.minor < b.price.minor ? -1 : a.price.minor > b.price.minor ? 1 : 0,
  );
  return (
    byPrice.find((snapshot) => snapshot.availability.available > 0) ??
    (byPrice[0] as BuyBoxVariantSnapshot)
  );
}

function chipStateOf(
  axes: readonly BuyBoxAxis[],
  snapshots: readonly BuyBoxVariantSnapshot[],
  selectedOptions: Readonly<Partial<Record<VariantAxisName, string>>>,
  axis: VariantAxisName,
  value: string,
): ChipState {
  const candidate: Partial<Record<VariantAxisName, string>> = { ...selectedOptions, [axis]: value };
  const matches = snapshots.filter((snapshot) =>
    axes.every((a) => {
      const wanted = candidate[a.name];
      return wanted === undefined || snapshot.options[a.name] === wanted;
    }),
  );
  if (matches.length === 0) {
    // The combination does not exist. Name the OTHER half of the combination in the words.
    const context =
      axes
        .filter((a) => a.name !== axis)
        .map((a) => selectedOptions[a.name])
        .find((v) => v !== undefined) ?? null;
    return { kind: 'not-made', context };
  }
  const target = pickTarget(matches);
  return { kind: target.availability.available > 0 ? 'available' : 'sold-out', target };
}

/** §7.7.2 (frame row): the price delta over the cheapest existing option, ON the button. */
function frameDelta(
  axes: readonly BuyBoxAxis[],
  snapshots: readonly BuyBoxVariantSnapshot[],
  selectedOptions: Readonly<Partial<Record<VariantAxisName, string>>>,
  axis: BuyBoxAxis,
  target: BuyBoxVariantSnapshot,
): Money | null {
  if (axis.name !== 'frame') return null;
  let cheapest: Money | null = null;
  for (const value of axis.values) {
    const state = chipStateOf(axes, snapshots, selectedOptions, axis.name, value);
    if (state.kind === 'not-made') continue;
    if (cheapest === null || state.target.price.minor < cheapest.minor) {
      cheapest = state.target.price;
    }
  }
  if (cheapest === null || target.price.minor <= cheapest.minor) return null;
  return subtract(target.price, cheapest);
}

export function VariantSelector({
  axes,
  snapshots,
  selectedVariantSlug,
  productSlug,
  onSelect,
  announce,
  registerPicker,
}: {
  readonly axes: readonly BuyBoxAxis[];
  readonly snapshots: readonly BuyBoxVariantSnapshot[];
  readonly selectedVariantSlug: string | null;
  readonly productSlug: string;
  readonly onSelect: (snapshot: BuyBoxVariantSnapshot) => void;
  /** The ONE polite live region's setter (AC-PDP-26) — owned by the buy box, never a second region here. */
  readonly announce: (message: string) => void;
  readonly registerPicker?: (element: HTMLElement | null) => void;
}) {
  const [notMadeLine, setNotMadeLine] = useState<string | null>(null);
  const selectedOptions = optionsOfSelected(snapshots, selectedVariantSlug);

  function activate(axis: BuyBoxAxis, value: string, state: ChipState): void {
    if (state.kind === 'not-made') {
      // §7.7.3: activating does nothing — except explain itself, in words.
      const line = NOT_MADE_LINE.replace('{value}', value).replace(
        '{context}',
        state.context ?? 'this combination',
      );
      setNotMadeLine(line);
      announce(line);
      return;
    }
    setNotMadeLine(null);
    onSelect(state.target);
  }

  return (
    <div
      className="ui-variant-selector"
      data-testid="variant-selector"
      ref={registerPicker}
      tabIndex={-1}
    >
      {axes.map((axis) => (
        <div className="ui-variant-axis" role="group" aria-label={axis.label} key={axis.name}>
          <span className="ui-variant-axis__label" aria-hidden="true">
            {axis.label}
          </span>
          <div className="ui-variant-axis__chips">
            {axis.values.map((value) => {
              const state = chipStateOf(axes, snapshots, selectedOptions, axis.name, value);
              const isSelected = selectedOptions[axis.name] === value;
              const delta =
                state.kind === 'not-made'
                  ? null
                  : frameDelta(axes, snapshots, selectedOptions, axis, state.target);
              const visibleLabel = delta === null ? value : `${value} (+${formatMoney(delta)})`;
              // §7.7.3's accessible names, exactly: "Indigo, sold out" · "Plum, not made
              // in Large" · the plain value when available.
              const accessibleName =
                state.kind === 'sold-out'
                  ? `${value}, sold out`
                  : state.kind === 'not-made'
                    ? `${value}, not made in ${state.context ?? 'this combination'}`
                    : null;
              return (
                <button
                  key={value}
                  type="button"
                  className={cn(
                    'ui-variant-chip',
                    axis.name === 'colour' && 'ui-variant-chip--swatch',
                    state.kind === 'sold-out' && 'ui-variant-chip--sold-out',
                    state.kind === 'not-made' && 'ui-variant-chip--not-made',
                  )}
                  aria-pressed={isSelected}
                  // §7.7.3: ONLY the does-not-exist chip is aria-disabled. The out-of-stock
                  // chip is fully selectable — disabling it captures no intent (AC-PDP-17).
                  aria-disabled={state.kind === 'not-made' ? true : undefined}
                  aria-label={accessibleName ?? undefined}
                  onClick={() => activate(axis, value, state)}
                  data-testid={`variant-chip-${axis.name}`}
                >
                  {visibleLabel}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      {notMadeLine !== null && (
        <p className="ui-variant-selector__note" data-testid="not-made-note">
          {notMadeLine}{' '}
          {/* D1 (14g): `/commissions/request` is phase 43 (M4) and does not exist. The
              "not made in that combination" invitation lands on the contact page instead,
              carrying the piece — the same destination every other enquiry CTA uses. */}
          <a className="ui-link ui-link--inline" href={contactHref(productSlug)}>
            {NOT_MADE_CTA}
          </a>
        </p>
      )}
    </div>
  );
}
