import { z } from 'zod';

import { CURRENCIES } from './currency';
import type { Currency } from './currency';
import { money } from './money';
import type { Money } from './money';

/**
 * `bigint` does not survive JSON.stringify — it throws. So Money crosses every serialization
 * boundary (server action results, job payloads, logs) in this envelope, with the minor units
 * as a decimal string. `deserializeMoney` is the trust-boundary inverse: Zod-validated, and
 * `{minor: 8400.5}` or `{currency: 'JPY'}` are refused, never coerced (DM-01).
 */
export type SerializedMoney = { minor: string; currency: Currency };

export const MoneySchema = z
  .object({
    // A decimal integer string, optionally negative. `8400.5` is a number, not a string,
    // and a string like "8400.5" fails the regex — both are refusals, not roundings.
    minor: z.string().regex(/^-?\d+$/, 'minor must be a decimal integer string'),
    currency: z.enum(CURRENCIES),
  })
  .transform(({ minor, currency }) => money(BigInt(minor), currency));

export function serializeMoney(m: Money): SerializedMoney {
  return { minor: m.minor.toString(), currency: m.currency };
}

export function deserializeMoney(v: unknown): Money {
  return MoneySchema.parse(v);
}
