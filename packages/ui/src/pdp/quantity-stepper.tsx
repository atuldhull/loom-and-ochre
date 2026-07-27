'use client';

import { useEffect, useState } from 'react';

/**
 * The quantity stepper (phase 9c §2.2; PRD §7.7.1, AC-PDP-05a). `−` / `+` at ≥ 44 × 44 px
 * with a TYPABLE `inputmode="numeric"` field between them (a stepper with no typable field
 * fails 2.5.7's spirit). Accessible names: "Decrease quantity" · "Increase quantity" ·
 * "Quantity".
 *
 * The ceiling is `AvailabilityView.quantityMax` — computed by core/ from
 * `available = quantity − reservedQuantity` (DM-07), NEVER the raw quantity. The component
 * is NOT RENDERED AT ALL when `showQuantityStepper` is false (ONE_OF_A_KIND,
 * SOLD_ARCHIVED, any `available = 0`): quantity is then fixed at 1 — no disabled control,
 * no hidden control (§7.7.1: "a stepper on a unique object is nonsense").
 *
 * §7-local FR-PDP-011: THIS CEILING IS A COURTESY. The server re-validates and clamps the
 * quantity at add-to-cart and again at checkout start, under `SELECT … FOR UPDATE` on the
 * `InventoryItem` row, against `available` — the server's clamp is the truth. Phase 17
 * builds it; nothing here is trusted by anything.
 */

/** §7.32 row 13, verbatim shape — "and it actually does set it." */
export const CLAMP_LINE = "There are only {n} of these. I've set it to {n}.";

/**
 * §7.7.1's trade funnel, verbatim, AT the ceiling and never before it — a statement of
 * fact, never an urgency device (NN-01, NN-02).
 */
export const TRADE_LINE_TEXT = "That's everything I can sell you here. Buying more?";
export const TRADE_LINE_CTA = 'Ask me about a trade order';

function fillClampLine(max: number): string {
  return CLAMP_LINE.replaceAll('{n}', String(max));
}

export function QuantityStepper({
  quantityMax,
  value,
  onChange,
  announce,
}: {
  /** `AvailabilityView.quantityMax` — already `min(available, type ceiling)` (core/). */
  readonly quantityMax: number;
  readonly value: number;
  readonly onChange: (next: number) => void;
  /** The ONE polite live region's setter (AC-PDP-26). */
  readonly announce: (message: string) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const [clampLine, setClampLine] = useState<string | null>(null);

  // The committed value is the truth; retyping resyncs the field (incl. variant changes).
  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  function commit(raw: string): void {
    const digits = raw.replace(/[^0-9]/g, '');
    setDraft(digits);
    if (digits === '') return; // wait for blur; an empty field is mid-edit, not zero
    const parsed = Number.parseInt(digits, 10);
    if (parsed > quantityMax) {
      // §7.32 row 13: clamp, SAY so, and actually set it — the field reads the ceiling.
      const line = fillClampLine(quantityMax);
      setDraft(String(quantityMax));
      setClampLine(line);
      announce(line);
      onChange(quantityMax);
      return;
    }
    setClampLine(null);
    onChange(Math.max(1, parsed));
  }

  const atCeiling = value >= quantityMax;

  return (
    <div className="ui-stepper-block" data-testid="quantity-stepper">
      <div className="ui-stepper">
        <button
          type="button"
          className="ui-stepper__button"
          aria-label="Decrease quantity"
          onClick={() => {
            setClampLine(null);
            onChange(Math.max(1, value - 1));
          }}
        >
          {/* U+2212 MINUS SIGN via charCode, pure-ASCII source — repo trap #5 (never a literal glyph in this file). */}
          {String.fromCharCode(0x2212)}
        </button>
        <input
          className="ui-stepper__input"
          inputMode="numeric"
          autoComplete="off"
          aria-label="Quantity"
          value={draft}
          onChange={(event) => commit(event.target.value)}
          onBlur={() => {
            if (draft === '') setDraft(String(value));
          }}
        />
        <button
          type="button"
          className="ui-stepper__button"
          aria-label="Increase quantity"
          onClick={() => {
            setClampLine(null);
            // At the ceiling `+` does nothing — the trade line below already says why.
            if (value < quantityMax) onChange(value + 1);
          }}
        >
          +
        </button>
      </div>
      {clampLine !== null && (
        <p className="ui-stepper__note" data-testid="quantity-clamp-note">
          {clampLine}
        </p>
      )}
      {atCeiling && (
        // §7.7.1: at the ceiling, not before it. Priya's funnel, stated as fact.
        <p className="ui-stepper__note" data-testid="trade-line">
          {TRADE_LINE_TEXT}{' '}
          <a className="ui-link ui-link--inline" href="/trade">
            {TRADE_LINE_CTA}
          </a>
          .
        </p>
      )}
    </div>
  );
}
