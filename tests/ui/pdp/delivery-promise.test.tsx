import type { DeliveryPromise } from '@repo/core';
import { DEGRADED_DELIVERY_COPY } from '@repo/core';
import { DeliveryPromiseLine } from '@repo/ui';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

/**
 * Phase 9b §6 — the delivery line, string-for-string against PRD §7.6.1's table (NN-05: a
 * date, never a speed) and §7.6.2's two verbatim degraded sentences. The Dates carry
 * Asia/Kolkata civil days at UTC midnight (the 9a calendar convention); the words are
 * locked, the dates are computed.
 */

const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));

function textOf(promise: DeliveryPromise): string {
  const { container } = render(<DeliveryPromiseLine promise={promise} />);
  return container.textContent ?? '';
}

describe('DeliveryPromiseLine — the four positive §7.6.1 shapes', () => {
  it('given SHIPS_BY inside one month, when rendered, then "Ships by 16 Jul → arrives 18–21 Jul."', () => {
    expect(
      textOf({
        kind: 'SHIPS_BY',
        shipBy: utc(2026, 7, 16),
        arriveFrom: utc(2026, 7, 18),
        arriveTo: utc(2026, 7, 21),
      }),
    ).toBe('Ships by 16 Jul → arrives 18–21 Jul.');
  });

  it('given MADE_BY across months with a why, when rendered, then "Made by 24 Jul → arrives 29 Jul – 2 Aug." plus the why line', () => {
    const { container } = render(
      <DeliveryPromiseLine
        promise={{
          kind: 'MADE_BY',
          madeBy: utc(2026, 7, 24),
          arriveFrom: utc(2026, 7, 29),
          arriveTo: utc(2026, 8, 2),
          why: 'Hand-dyed, rested 48 hours, then blocked.',
          monthFullPrefix: null,
        }}
      />,
    );
    expect(container.querySelector('.ui-buybox__delivery-line')).toHaveTextContent(
      'Made by 24 Jul → arrives 29 Jul – 2 Aug.',
    );
    // AC-PDP-07: the one-line why renders when the promise carries one.
    expect(container.querySelector('.ui-buybox__delivery-why')).toHaveTextContent(
      'Hand-dyed, rested 48 hours, then blocked.',
    );
  });

  it('given MADE_BY with a null why, when rendered, then no why line exists — never generated', () => {
    const { container } = render(
      <DeliveryPromiseLine
        promise={{
          kind: 'MADE_BY',
          madeBy: utc(2026, 7, 24),
          arriveFrom: utc(2026, 7, 29),
          arriveTo: utc(2026, 8, 2),
          why: null,
          monthFullPrefix: null,
        }}
      />,
    );
    expect(container.querySelector('.ui-buybox__delivery-why')).toBeNull();
  });

  it('given the month-full MADE_BY, when rendered, then "August is full. Made by 12 Sep → arrives 17–20 Sep."', () => {
    expect(
      textOf({
        kind: 'MADE_BY',
        madeBy: utc(2026, 9, 12),
        arriveFrom: utc(2026, 9, 17),
        arriveTo: utc(2026, 9, 20),
        why: null,
        monthFullPrefix: 'August is full.',
      }),
    ).toBe('August is full. Made by 12 Sep → arrives 17–20 Sep.');
  });

  it('given RELEASES, when rendered, then "Releases 14 Aug → arrives 17–20 Aug."', () => {
    expect(
      textOf({
        kind: 'RELEASES',
        releasesOn: utc(2026, 8, 14),
        arriveFrom: utc(2026, 8, 17),
        arriveTo: utc(2026, 8, 20),
      }),
    ).toBe('Releases 14 Aug → arrives 17–20 Aug.');
  });

  it('given an arrival range collapsing to one day, when rendered, then a single date — never an empty range', () => {
    expect(
      textOf({
        kind: 'SHIPS_BY',
        shipBy: utc(2026, 7, 16),
        arriveFrom: utc(2026, 7, 19),
        arriveTo: utc(2026, 7, 19),
      }),
    ).toBe('Ships by 16 Jul → arrives 19 Jul.');
  });
});

describe('DeliveryPromiseLine — the two verbatim §7.6.2 degraded strings', () => {
  it('given SHIP_DATE_ONLY, when rendered, then the §7.6.2 row-4 sentence character-for-character', () => {
    expect(textOf({ kind: 'SHIP_DATE_ONLY', shipBy: utc(2026, 7, 16) })).toBe(
      DEGRADED_DELIVERY_COPY.SHIP_DATE_ONLY.replace('{shipBy}', '16 Jul'),
    );
  });

  it('given SHIP_DATE_ONLY, when rendered, then the pincode control is an INERT anchor (no href) this phase', () => {
    const { container } = render(
      <DeliveryPromiseLine promise={{ kind: 'SHIP_DATE_ONLY', shipBy: utc(2026, 7, 16) }} />,
    );
    const anchor = container.querySelector('a');
    expect(anchor).not.toBeNull();
    expect(anchor).toHaveTextContent('[Enter your pincode]');
    expect(anchor?.hasAttribute('href')).toBe(false);
  });

  it('given CARRIER_DEGRADED, when rendered, then the DEGRADED sentence character-for-character — the one permitted, labelled speed', () => {
    expect(textOf({ kind: 'CARRIER_DEGRADED', shipBy: utc(2026, 7, 16) })).toBe(
      DEGRADED_DELIVERY_COPY.CARRIER_DEGRADED.replace('{shipBy}', '16 Jul'),
    );
  });
});

describe('DeliveryPromiseLine — NONE (canon §5.1)', () => {
  it('given NONE, when rendered, then no delivery line exists at all', () => {
    const { container } = render(<DeliveryPromiseLine promise={{ kind: 'NONE' }} />);
    expect(container.innerHTML).toBe('');
  });
});
