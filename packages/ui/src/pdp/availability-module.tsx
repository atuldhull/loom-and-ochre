import type { AvailabilityView, BadgeTone } from '@repo/core';

import { cn } from '../cn';

/**
 * The PDP availability module (phase 9b §2.2; PRD §7.5): the badge pill + the sub-line.
 *
 * Every string here CAME OUT of `AvailabilityView` — the badge and the sub-line are resolved
 * by `core/catalog` from one server read (AC-PDP-02), never composed in a component (the
 * copy-lint fails a literal badge string in ui/). The pill is `type.micro`, uppercase via
 * CSS — the DOM string stays sentence case (FR-DS-013).
 *
 * Tone (§7.5's colour column): INK on `surface.raised` · WARNING (`status.warning` text, the
 * month-full MTO row) · ACCENT (the PRE_ORDER row) · SOLD (`status.sold` Graphite — never
 * `status.danger`, canon §5.2). Colour is never the only cue (AC-PDP-25): the badge and the
 * sub-line always carry the words.
 */

const TONE_CLASS: Readonly<Record<BadgeTone, string>> = {
  INK: 'ui-badge--quiet',
  WARNING: 'ui-badge--quiet ui-badge--tone-warning',
  ACCENT: 'ui-badge--quiet ui-badge--tone-accent',
  SOLD: 'ui-badge--sold',
};

export function AvailabilityModule({
  availability,
  subLineOverride,
}: {
  readonly availability: AvailabilityView;
  /**
   * The one sanctioned override: a SOLD_ARCHIVED Product with no recorded `soldAt` has a
   * null sub-line from the projection (no invented month) — `sold-state.tsx` passes the
   * §11.7.1 "withdrawn without a sale" sentence here. Nothing else may use it.
   */
  readonly subLineOverride?: string | null;
}) {
  const subLine = availability.subLine ?? subLineOverride ?? null;
  return (
    <div className="ui-availability" data-testid="availability-module">
      <span className={cn('ui-badge', TONE_CLASS[availability.badgeTone])} data-testid="pdp-badge">
        {availability.badge}
      </span>
      {subLine !== null && (
        <p className="m-0 text-body-s text-ink-secondary" data-testid="pdp-sub-line">
          {subLine}
        </p>
      )}
    </div>
  );
}
