import type { DeliveryPromise } from '@repo/core';
import { DEGRADED_DELIVERY_COPY, fillCopy, formatShortDate } from '@repo/core';
import type { ReactNode } from 'react';

/* eslint-disable jsx-a11y/anchor-is-valid -- the "Check delivery" pincode control is INERT
   this phase (phase 9b §2.2; phase 21 wires it): an anchor with no href is not focusable and
   announces as plain text, which is the honest rendering of a control that does nothing. */

/**
 * The NN-05 delivery line (phase 9b §2.2; PRD §7.6): a DATE RANGE, never a speed. The
 * struct was composed by `core/shipping` from the same server read as the badge — this file
 * only formats. Verbatim §7.6.1 shapes, en dash (U+2013) in ranges, `→` (U+2192) between
 * clauses; all dates are `en-IN` short dates of Asia/Kolkata civil days (the Dates carry a
 * civil date at UTC midnight — `formatShortDate` formats at UTC for exactly this reason).
 *
 * `SHIP_DATE_ONLY` / `CARRIER_DEGRADED` print `DEGRADED_DELIVERY_COPY` character-for-
 * character (§7.6.2 row 4 and the DEGRADED state — the ONE permitted place a speed appears,
 * explicitly labelled as an estimate). `NONE` (SOLD_ARCHIVED) renders no delivery line at
 * all (canon §5.1).
 */

const EN_DASH = '–';
const ARROW = '→';

/** `18–21 Jul` (same civil month) · `29 Jul – 2 Aug` (across months) · `16 Jul` (equal). */
function formatArrivalRange(from: Date, to: Date): string {
  if (from.getTime() === to.getTime()) return formatShortDate(from);
  const sameMonth =
    from.getUTCFullYear() === to.getUTCFullYear() && from.getUTCMonth() === to.getUTCMonth();
  if (sameMonth) {
    return `${String(from.getUTCDate())}${EN_DASH}${formatShortDate(to)}`;
  }
  return `${formatShortDate(from)} ${EN_DASH} ${formatShortDate(to)}`;
}

/** The SHIP_DATE_ONLY sentence, with `[Enter your pincode]` rendered as the inert control. */
function ShipDateOnly({ shipBy }: { readonly shipBy: Date }) {
  const sentence = fillCopy(DEGRADED_DELIVERY_COPY.SHIP_DATE_ONLY, {
    shipBy: formatShortDate(shipBy),
  });
  const marker = '[Enter your pincode]';
  const at = sentence.indexOf(marker);
  /* v8 ignore next — the constant carries the marker; total anyway. */
  if (at === -1) return <>{sentence}</>;
  return (
    <>
      {sentence.slice(0, at)}
      <a className="ui-link ui-link--inline">{marker}</a>
      {sentence.slice(at + marker.length)}
    </>
  );
}

export function DeliveryPromiseLine({ promise }: { readonly promise: DeliveryPromise }) {
  if (promise.kind === 'NONE') return null; // SOLD_ARCHIVED: no delivery line (canon §5.1)

  let line: ReactNode;
  let why: string | null = null;

  switch (promise.kind) {
    case 'SHIPS_BY':
      line = `Ships by ${formatShortDate(promise.shipBy)} ${ARROW} arrives ${formatArrivalRange(promise.arriveFrom, promise.arriveTo)}.`;
      break;
    case 'MADE_BY': {
      const prefix = promise.monthFullPrefix === null ? '' : `${promise.monthFullPrefix} `;
      line = `${prefix}Made by ${formatShortDate(promise.madeBy)} ${ARROW} arrives ${formatArrivalRange(promise.arriveFrom, promise.arriveTo)}.`;
      why = promise.why;
      break;
    }
    case 'RELEASES':
      line = `Releases ${formatShortDate(promise.releasesOn)} ${ARROW} arrives ${formatArrivalRange(promise.arriveFrom, promise.arriveTo)}.`;
      break;
    case 'SHIP_DATE_ONLY':
      line = <ShipDateOnly shipBy={promise.shipBy} />;
      break;
    case 'CARRIER_DEGRADED':
      line = fillCopy(DEGRADED_DELIVERY_COPY.CARRIER_DEGRADED, {
        shipBy: formatShortDate(promise.shipBy),
      });
      break;
  }

  return (
    <div className="ui-buybox__delivery" data-testid="delivery-promise">
      <p className="ui-buybox__delivery-line">{line}</p>
      {/* AC-PDP-07: the one-line *why*, whenever the promise carries one — her sentence,
          never generated. */}
      {why !== null && <p className="ui-buybox__delivery-why">{why}</p>}
    </div>
  );
}
