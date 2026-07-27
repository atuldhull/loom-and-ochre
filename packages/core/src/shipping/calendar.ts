/**
 * core/shipping/calendar — Asia/Kolkata civil-date arithmetic, framework-free and clock-free
 * (phase 9a §2.2). Every instant that enters this module is converted ONCE to an IST civil
 * date and every computation happens in integer epoch-day space, so the same inputs produce
 * the same dates under TZ=UTC, TZ=Asia/Kolkata and TZ=America/Los_Angeles alike (AC 7) —
 * no `new Date()` here, no local-time getter anywhere.
 *
 * IST is a FIXED offset (UTC+05:30, no DST, unchanged since 1945), which is why plain
 * offset arithmetic is correct and no time-zone database is needed. A UTC server that says
 * "Ships by 15 Jul" when the studio's calendar says 16 Jul is a broken promise (NN-05).
 */

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const MS_PER_DAY = 86_400_000;

/** English month names — en-IN month names are the English ones; fixed so no ICU variance. */
export const MONTH_NAMES = Object.freeze([
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const);

/** An IST civil date as days since 1970-01-01 (civil). The module's working currency. */
export type EpochDay = number;

/** A studio closure range, both ends inclusive, as `'YYYY-MM-DD'` civil dates (NN-07: a Setting). */
export type StudioClosure = {
  readonly from: string;
  readonly to: string;
};

/** The instant's civil date in Asia/Kolkata, as an epoch day. */
export function istEpochDay(instant: Date): EpochDay {
  return Math.floor((instant.getTime() + IST_OFFSET_MS) / MS_PER_DAY);
}

/** `'YYYY-MM-DD'` → epoch day. A calendar date has no time zone and must never gain one. */
export function isoDateToEpochDay(isoDate: string): EpochDay {
  const [year = 0, month = 1, day = 1] = isoDate.split('-').map((part) => parseInt(part, 10));
  return Math.floor(Date.UTC(year, month - 1, day) / MS_PER_DAY);
}

/**
 * Epoch day → a Date at UTC midnight of that civil date. The convention every consumer
 * shares (badge.ts's `formatShortDate` formats at UTC for exactly this reason): the Date is
 * a calendar-date carrier, not an instant.
 */
export function epochDayToUtcDate(day: EpochDay): Date {
  return new Date(day * MS_PER_DAY);
}

/** 0 = Sunday … 6 = Saturday, from pure integer arithmetic (1970-01-01 was a Thursday). */
export function weekdayOf(day: EpochDay): number {
  return (((day + 4) % 7) + 7) % 7;
}

export function isSunday(day: EpochDay): boolean {
  return weekdayOf(day) === 0;
}

/** Civil year (index 0) / month 1–12 (index 1) / day-of-month (index 2) of an epoch day. */
export function civilOf(day: EpochDay): { year: number; month: number; dayOfMonth: number } {
  const date = epochDayToUtcDate(day);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    dayOfMonth: date.getUTCDate(),
  };
}

/** The §7.5 badge month name of an epoch day ("August"). */
export function monthNameOf(day: EpochDay): string {
  return MONTH_NAMES[civilOf(day).month - 1] as string;
}

/** True when the two epoch days fall in the same IST civil (year, month). */
export function sameCivilMonth(a: EpochDay, b: EpochDay): boolean {
  const ca = civilOf(a);
  const cb = civilOf(b);
  return ca.year === cb.year && ca.month === cb.month;
}

function isClosed(day: EpochDay, closures: readonly StudioClosure[]): boolean {
  return closures.some(
    (range) => day >= isoDateToEpochDay(range.from) && day <= isoDateToEpochDay(range.to),
  );
}

/**
 * The dispatch-date rule (phase 9a §2.2 / FR-PDP-010), one implementation:
 *
 *   1. `leadTimeDays` consume calendar days, EXCEPT that a `studioClosureDates` day never
 *      consumes one — a lead time crossing a closure range shifts the date day-for-day.
 *   2. The resulting dispatch date then rolls FORWARD off any Sunday or closure — a parcel
 *      never leaves the studio on a Sunday (FR-PDP-010) or on a day she is closed.
 *
 * The calendar reading of `leadTimeDays` (Sundays inside the window consume lead time) is
 * the only reading under which the phase file's pinned example holds — `leadTimeDays = 14`
 * on 10 Jul ⇒ made by 24 Jul (canon §5.1's own arithmetic: 10 + 14). A strict
 * skip-Sundays working-day count can never land 10 Jul + 14 on the 24th (the 14-day span
 * always holds ≥ 2 Sundays). Flagged for the Lead PM (phase 9a report, assumption 1).
 */
export function dispatchDay(
  start: EpochDay,
  leadTimeDays: number,
  closures: readonly StudioClosure[],
): EpochDay {
  let day = start;
  let remaining = Math.max(0, Math.floor(leadTimeDays));
  while (remaining > 0) {
    day += 1;
    if (!isClosed(day, closures)) remaining -= 1;
  }
  while (isSunday(day) || isClosed(day, closures)) {
    day += 1;
  }
  return day;
}

/**
 * The first day of `(year, month)` on which the studio can dispatch/start — not a Sunday,
 * not closed. The §2.3 read model uses this as the promised `monthStart` when the current
 * month's capacity is full.
 */
export function firstDispatchableDayOfMonth(
  year: number,
  month: number,
  closures: readonly StudioClosure[],
): EpochDay {
  let day = Math.floor(Date.UTC(year, month - 1, 1) / MS_PER_DAY);
  while (isSunday(day) || isClosed(day, closures)) {
    day += 1;
  }
  return day;
}

/** The epoch day of the first day of the month `offset` months after `day`'s month. */
export function startOfMonthOffset(day: EpochDay, offset: number): EpochDay {
  const { year, month } = civilOf(day);
  return Math.floor(Date.UTC(year, month - 1 + offset, 1) / MS_PER_DAY);
}
