import { describe, expect, it } from 'vitest';

import {
  sparklineGeometry,
  studioDaysLabel,
  TODAY_VIEW_HREF,
  undoAffordanceFor,
} from '@repo/core/console';

/**
 * core/console/today — the pure PRESENTATION helpers 34c adds (§2.3/§2.4/§2.5/§2.6). No DOM, no
 * money-as-float: the sparkline keeps its `bigint` right up to the pixel.
 */

describe('TODAY_VIEW_HREF — each row links to its pre-filtered saved view (§2.3, AC-03.3)', () => {
  it('to-pack lands on /orders?view=to-pack (34a echoes the param)', () => {
    expect(TODAY_VIEW_HREF.TO_PACK).toBe('/orders?view=to-pack');
  });

  it('every row carries a ?view= param', () => {
    for (const href of Object.values(TODAY_VIEW_HREF)) {
      expect(href).toContain('?view=');
    }
  });
});

describe('studioDaysLabel — overdue is carried by the WORD, never colour alone (§2.5, A11Y)', () => {
  it('a negative number reads "overdue by N days"', () => {
    expect(studioDaysLabel(-5)).toBe('overdue by 5 days');
    expect(studioDaysLabel(-1)).toBe('overdue by 1 day');
  });

  it('zero is "due today", positive is "N days left", null is "no ship date yet"', () => {
    expect(studioDaysLabel(0)).toBe('due today');
    expect(studioDaysLabel(1)).toBe('1 day left');
    expect(studioDaysLabel(4)).toBe('4 days left');
    expect(studioDaysLabel(null)).toBe('no ship date yet');
  });
});

describe('undoAffordanceFor — the ADM-003 boundary as a value (§2.6, AC-11)', () => {
  it('an unregistered action earns NO undo affordance', () => {
    expect(undoAffordanceFor(undefined)).toBe('none');
  });

  it('an unguarded action earns the inline Undo', () => {
    expect(undoAffordanceFor({ guarded: false })).toBe('undo');
  });

  it('a guarded action earns only the link to /audit — never an inline Undo here', () => {
    expect(undoAffordanceFor({ guarded: true })).toBe('audit-link');
  });
});

describe('sparklineGeometry — hand-drawn, no chart library, money stays bigint (§2.4, DM-01)', () => {
  it('maps the tallest day to the top and a zero day to the baseline', () => {
    const series = [
      { capturedMinor: 0n },
      { capturedMinor: 100000n },
      { capturedMinor: 50000n },
    ];
    const geometry = sparklineGeometry(series, 200, 40);
    expect(geometry.points).toHaveLength(3);
    // The zero day sits on the baseline (y === height); the max day at the top (y === 0).
    expect(geometry.points[0]?.y).toBe(40);
    expect(geometry.points[1]?.y).toBe(0);
    expect(geometry.points[2]?.y).toBe(20);
    expect(geometry.polyline.split(' ')).toHaveLength(3);
  });

  it('an all-zero series draws a flat baseline (no divide-by-zero)', () => {
    const geometry = sparklineGeometry([{ capturedMinor: 0n }, { capturedMinor: 0n }], 100, 30);
    for (const point of geometry.points) expect(point.y).toBe(30);
  });

  it('a day whose refunds exceeded captures clamps to the baseline, never below', () => {
    const geometry = sparklineGeometry([{ capturedMinor: -5000n }, { capturedMinor: 10000n }], 100, 20);
    expect(geometry.points[0]?.y).toBe(20); // clamped, not negative-inverted
    expect(geometry.points[1]?.y).toBe(0);
  });

  it('an empty series yields no points and an empty polyline', () => {
    const geometry = sparklineGeometry([]);
    expect(geometry.points).toHaveLength(0);
    expect(geometry.polyline).toBe('');
  });
});
