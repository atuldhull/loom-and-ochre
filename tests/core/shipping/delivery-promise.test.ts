import {
  composeDeliveryPromise,
  DEGRADED_DELIVERY_COPY,
  dispatchDay,
  epochDayToUtcDate,
  firstDispatchableDayOfMonth,
  isoDateToEpochDay,
  isSunday,
  istEpochDay,
} from '@repo/core';
import type { DeliveryPromise, DeliveryPromiseInput, StudioClosure } from '@repo/core';
import { describe, expect, it } from 'vitest';

/**
 * Phase 9a AC 7/8 — the delivery promise is a DATE, never a speed (NN-05), computed on the
 * Asia/Kolkata civil calendar from an injected `today`. Every expected date below is a fixed
 * calendar fact; the suite must produce IDENTICAL output under TZ=UTC, TZ=Asia/Kolkata and
 * TZ=America/Los_Angeles (§7 step 3 runs it three times) — nothing here may touch local time.
 *
 * The two degraded sentences are §7.6.2's, verbatim (the em dash and the 2–4 en dash are the
 * PRD's own glyphs).
 */

/** 2026-07-10 (an IST Friday), noon IST as an instant. */
const TODAY = new Date('2026-07-10T06:30:00.000Z');
const IN_TRANSIT = { minDays: 3, maxDays: 7 }; // the static adapter's India lane

function input(overrides: Partial<DeliveryPromiseInput>): DeliveryPromiseInput {
  return {
    availabilityType: 'LIMITED_STOCK',
    leadTimeDays: 2,
    leadTimeWhy: null,
    releaseDate: null,
    capacity: null,
    isPurchasable: true,
    today: TODAY,
    closures: [],
    bufferDays: 2,
    transit: IN_TRANSIT,
    ...overrides,
  };
}

function iso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

describe('the six kinds (phase 9a §2.2)', () => {
  it('given a LIMITED_STOCK lead of 2 days on Fri 10 Jul, when composed, then SHIPS_BY rolls off Sunday 12 Jul to Mon 13 Jul with a transit+buffer arrival RANGE', () => {
    const promise = composeDeliveryPromise(input({}));
    expect(promise.kind).toBe('SHIPS_BY');
    if (promise.kind !== 'SHIPS_BY') return;
    expect(iso(promise.shipBy)).toBe('2026-07-13'); // 10 + 2 = Sun 12 Jul → never a Sunday
    expect(iso(promise.arriveFrom)).toBe('2026-07-18'); // +3 transit +2 buffer
    expect(iso(promise.arriveTo)).toBe('2026-07-22'); // +7 transit +2 buffer
  });

  it('given ONE_OF_A_KIND, when composed, then the same SHIPS_BY shape', () => {
    const promise = composeDeliveryPromise(
      input({ availabilityType: 'ONE_OF_A_KIND', leadTimeDays: 3 }),
    );
    expect(promise.kind).toBe('SHIPS_BY');
  });

  it('given the §6 pinned MTO case — leadTimeDays 14 on 10 Jul with July slots — when composed, then madeBy 24 Jul and arrives 29 Jul – 2 Aug', () => {
    const promise = composeDeliveryPromise(
      input({
        availabilityType: 'MADE_TO_ORDER',
        leadTimeDays: 14,
        leadTimeWhy: 'Hand-dyed, rested 48 hours, then blocked.',
        capacity: { monthStart: TODAY },
      }),
    );
    expect(promise.kind).toBe('MADE_BY');
    if (promise.kind !== 'MADE_BY') return;
    expect(iso(promise.madeBy)).toBe('2026-07-24'); // canon §5.1's own arithmetic: 10 + 14
    expect(iso(promise.arriveFrom)).toBe('2026-07-29');
    expect(iso(promise.arriveTo)).toBe('2026-08-02');
    expect(promise.why).toBe('Hand-dyed, rested 48 hours, then blocked.');
    expect(promise.monthFullPrefix).toBeNull();
  });

  it('given the month full and August promised, when composed, then the prefix names the CURRENT month and madeBy falls in August (AC 7)', () => {
    const monthStart = epochDayToUtcDate(
      firstDispatchableDayOfMonth(2026, 8, []), // Sat 1 Aug 2026 — dispatchable
    );
    const promise = composeDeliveryPromise(
      input({
        availabilityType: 'MADE_TO_ORDER',
        leadTimeDays: 14,
        leadTimeWhy: 'Hand-dyed, rested 48 hours, then blocked.',
        capacity: { monthStart },
      }),
    );
    expect(promise.kind).toBe('MADE_BY');
    if (promise.kind !== 'MADE_BY') return;
    expect(promise.monthFullPrefix).toBe('July is full.');
    expect(iso(promise.madeBy)).toBe('2026-08-15'); // 1 Aug + 14 = Sat 15 Aug
    expect(iso(promise.madeBy).slice(5, 7)).toBe('08');
  });

  it('given a lead time under 6 days, when composed, then no why line even when the column has one (AC-PDP-07)', () => {
    const promise = composeDeliveryPromise(
      input({
        availabilityType: 'MADE_TO_ORDER',
        leadTimeDays: 5,
        leadTimeWhy: 'Blocked and rested.',
        capacity: { monthStart: TODAY },
      }),
    );
    if (promise.kind !== 'MADE_BY') throw new Error('expected MADE_BY');
    expect(promise.why).toBeNull();
  });

  it('given a long lead with a NULL column, when composed, then why stays null — never generated', () => {
    const promise = composeDeliveryPromise(
      input({
        availabilityType: 'MADE_TO_ORDER',
        leadTimeDays: 21,
        leadTimeWhy: null,
        capacity: { monthStart: TODAY },
      }),
    );
    if (promise.kind !== 'MADE_BY') throw new Error('expected MADE_BY');
    expect(promise.why).toBeNull();
  });

  it('given a PRE_ORDER releasing Fri 14 Aug, when composed, then RELEASES names the date and the window starts there (canon §5.1: lead 0 from releaseDate)', () => {
    const promise = composeDeliveryPromise(
      input({
        availabilityType: 'PRE_ORDER',
        leadTimeDays: 2, // deliberately ignored: PRE_ORDER ships from the release date
        releaseDate: new Date('2026-08-14T00:00:00.000Z'),
      }),
    );
    expect(promise.kind).toBe('RELEASES');
    if (promise.kind !== 'RELEASES') return;
    expect(iso(promise.releasesOn)).toBe('2026-08-14');
    expect(iso(promise.arriveFrom)).toBe('2026-08-19'); // 14 Aug (Fri, dispatchable) +3+2
    expect(iso(promise.arriveTo)).toBe('2026-08-23');
  });

  it('given SOLD_ARCHIVED, when composed, then NONE — no delivery line at all', () => {
    expect(composeDeliveryPromise(input({ availabilityType: 'SOLD_ARCHIVED' }))).toEqual({
      kind: 'NONE',
    });
  });

  it('given nothing purchasable, when composed, then NONE — a promise nobody can act on is theatre', () => {
    expect(composeDeliveryPromise(input({ isPurchasable: false }))).toEqual({ kind: 'NONE' });
  });

  it('given no known destination, when composed, then SHIP_DATE_ONLY with the dispatch date and no invented arrival', () => {
    const promise = composeDeliveryPromise(input({ transit: null }));
    expect(promise).toEqual({ kind: 'SHIP_DATE_ONLY', shipBy: new Date('2026-07-13T00:00:00Z') });
  });

  it('given the estimator unavailable, when composed, then CARRIER_DEGRADED', () => {
    const promise = composeDeliveryPromise(input({ transit: 'UNAVAILABLE' }));
    expect(promise.kind).toBe('CARRIER_DEGRADED');
  });
});

describe('working-day honesty (FR-PDP-010 — AC 8)', () => {
  const DIWALI: StudioClosure[] = [{ from: '2026-11-08', to: '2026-11-12' }];
  const NOVEMBER = new Date('2026-11-02T06:30:00.000Z'); // Mon 2 Nov 2026 IST

  it('given a lead time crossing a closure range, when composed, then the date shifts day-for-day past it', () => {
    const closed = composeDeliveryPromise(
      input({ today: NOVEMBER, leadTimeDays: 8, closures: DIWALI }),
    );
    const open = composeDeliveryPromise(input({ today: NOVEMBER, leadTimeDays: 8 }));
    if (closed.kind !== 'SHIPS_BY' || open.kind !== 'SHIPS_BY')
      throw new Error('expected SHIPS_BY');
    expect(iso(open.shipBy)).toBe('2026-11-10'); // 2 + 8
    expect(iso(closed.shipBy)).toBe('2026-11-16'); // five closed days shift 10 Nov → Sun 15 → Mon 16
  });

  it('given any (start, lead) pair over a year, when the dispatch day is computed, then it is NEVER a Sunday and never a closed day', () => {
    const start = istEpochDay(TODAY);
    for (let offset = 0; offset < 366; offset += 7) {
      for (const lead of [1, 2, 3, 14, 30, 45]) {
        const day = dispatchDay(start + offset, lead, DIWALI);
        expect(day % 7, `start+${String(offset)} lead ${String(lead)}`).not.toBe(
          // epochDay % 7 === 3 ⇔ Sunday (1970-01-01 was a Thursday)
          3,
        );
        expect(day < isoDateToEpochDay('2026-11-08') || day > isoDateToEpochDay('2026-11-12')).toBe(
          true,
        );
      }
    }
  });

  it('given a dispatch landing inside the closure itself, when composed, then it rolls forward past the range', () => {
    // Fri 6 Nov + 2 = Sun 8 Nov (also closed) → rolls to Fri 13 Nov.
    const promise = composeDeliveryPromise(
      input({ today: new Date('2026-11-06T06:30:00.000Z'), leadTimeDays: 2, closures: DIWALI }),
    );
    if (promise.kind !== 'SHIPS_BY') throw new Error('expected SHIPS_BY');
    expect(iso(promise.shipBy)).toBe('2026-11-13');
  });
});

describe('the §7.6.2 degraded copy — verbatim, frozen (AC 8)', () => {
  it('given the two sentences, when read, then they are the PRD strings character for character', () => {
    expect(DEGRADED_DELIVERY_COPY.SHIP_DATE_ONLY).toBe(
      'Ships by {shipBy}. [Enter your pincode] for an arrival date.',
    );
    expect(DEGRADED_DELIVERY_COPY.CARRIER_DEGRADED).toBe(
      "Ships by {shipBy}. I can't compute the arrival date right now — the courier's system is down. It is normally 2–4 days to a metro from dispatch, and you will get the exact tracked date in your confirmation email.",
    );
    expect(Object.isFrozen(DEGRADED_DELIVERY_COPY)).toBe(true);
  });
});

describe('time-zone independence (AC 7 — the §7 step-3 tri-TZ runs must not move a date)', () => {
  it('given the same instant expressed at different clock times, when composed, then the promise is identical — only the IST civil date matters', () => {
    const noonIst = composeDeliveryPromise(input({ today: new Date('2026-07-10T06:30:00.000Z') }));
    const almostMidnightIst = composeDeliveryPromise(
      input({ today: new Date('2026-07-10T18:29:00.000Z') }), // 23:59 IST, still 10 Jul
    );
    expect(almostMidnightIst).toEqual(noonIst);
  });

  it('given an instant that is 9 Jul in UTC but already 10 Jul in IST, when composed, then the IST date wins', () => {
    const lateUtc = composeDeliveryPromise(input({ today: new Date('2026-07-09T19:30:00.000Z') })); // 01:00 IST 10 Jul
    const noonIst = composeDeliveryPromise(input({ today: new Date('2026-07-10T06:30:00.000Z') }));
    expect(lateUtc).toEqual(noonIst);
  });
});

describe('totality — DB-impossible inputs never crash and never invent a date', () => {
  it('given a PRE_ORDER without a releaseDate, when composed, then NONE', () => {
    const promise: DeliveryPromise = composeDeliveryPromise(
      input({ availabilityType: 'PRE_ORDER', releaseDate: null }),
    );
    expect(promise).toEqual({ kind: 'NONE' });
  });

  it('given a MADE_TO_ORDER without a capacity read, when composed, then NONE', () => {
    expect(
      composeDeliveryPromise(input({ availabilityType: 'MADE_TO_ORDER', capacity: null })),
    ).toEqual({ kind: 'NONE' });
  });

  it('given a zero or negative lead time, when composed, then dispatch is today rolled to a working day, never the past', () => {
    const promise = composeDeliveryPromise(input({ leadTimeDays: 0 }));
    if (promise.kind !== 'SHIPS_BY') throw new Error('expected SHIPS_BY');
    expect(iso(promise.shipBy)).toBe('2026-07-10');
  });
});

describe('the Asia/Kolkata calendar helpers (core/shipping/calendar)', () => {
  it('given a month whose 1st is a Sunday (Nov 2026), when the first dispatchable day is found, then it is the 2nd', () => {
    const day = firstDispatchableDayOfMonth(2026, 11, []);
    expect(iso(epochDayToUtcDate(day))).toBe('2026-11-02');
  });

  it('given a closure covering the first days of a month, when the first dispatchable day is found, then it clears both the closure and the Sunday', () => {
    // Aug 2026 starts Saturday; closed 1–8 ⇒ 9 Aug is a Sunday ⇒ the 10th.
    const day = firstDispatchableDayOfMonth(2026, 8, [{ from: '2026-08-01', to: '2026-08-08' }]);
    expect(iso(epochDayToUtcDate(day))).toBe('2026-08-10');
  });

  it('given an ordinary month (Jul 2026, starts Wednesday), when found, then the 1st itself', () => {
    expect(iso(epochDayToUtcDate(firstDispatchableDayOfMonth(2026, 7, [])))).toBe('2026-07-01');
  });

  it('given 1970-01-01 (a Thursday), when the weekday is computed, then pure integer arithmetic gets it right across the epoch', () => {
    expect(isSunday(isoDateToEpochDay('1970-01-01'))).toBe(false);
    expect(isSunday(isoDateToEpochDay('2026-07-12'))).toBe(true); // a known IST Sunday
    expect(isSunday(isoDateToEpochDay('2026-07-13'))).toBe(false);
  });

  it('given an instant late in the UTC day, when converted, then the IST civil date is already tomorrow', () => {
    // 20:00 UTC on 9 Jul = 01:30 IST on 10 Jul.
    expect(istEpochDay(new Date('2026-07-09T20:00:00.000Z'))).toBe(isoDateToEpochDay('2026-07-10'));
  });
});
