// FIXTURE — deliberately illegal. Proves scripts/check-money-signatures.ts refuses a bare
// `number` in an exported money signature. Excluded from tsc, eslint and the real scan.
export function total(a: number): number {
  return a;
}
