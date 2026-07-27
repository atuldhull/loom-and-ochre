// FIXTURE — deliberately illegal. Proves scripts/check-money-columns.ts fails a numeric
// money column by name. Excluded from tsc, eslint and the real scan (it lives under
// tests/fixtures/, outside db/ and core/). Do not "fix" this file.
export const bad = {
  priceMinor: numeric('priceMinor', { precision: 10, scale: 2 }),
};
