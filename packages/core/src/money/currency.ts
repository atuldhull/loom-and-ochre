/**
 * D1: INR is the default display and settlement currency; USD/GBP/EUR are presentment
 * currencies for international customers. A price is a `VariantPrice` row per currency —
 * there is no FX conversion anywhere in the system.
 */
export const CURRENCIES = ['INR', 'USD', 'GBP', 'EUR'] as const;

export type Currency = (typeof CURRENCIES)[number];

/**
 * Minor-unit exponent per ISO 4217 — all four are 2 today. Zero-decimal currencies live
 * HERE, in the formatter's arithmetic, never in the schema (DM-01): if JPY ever joins,
 * the database still stores integers and only this table changes.
 *
 * A `Record<Currency, number>` is a constant, not a signature — the one sanctioned `number`
 * in this package (see scripts/check-money-signatures.ts).
 */
export const CURRENCY_EXPONENT: Record<Currency, number> = {
  INR: 2,
  USD: 2,
  GBP: 2,
  EUR: 2,
};

export function isCurrency(value: unknown): value is Currency {
  return typeof value === 'string' && (CURRENCIES as readonly string[]).includes(value);
}
