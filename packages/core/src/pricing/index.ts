/**
 * core/pricing — the price-change guard, pure (phase 33a).
 *
 * REACHABLE ONLY VIA THE `"./pricing"` SUBPATH: `import { evaluatePriceChange } from
 * '@repo/core/pricing'`. Deliberately ABSENT from the core barrel (`packages/core/src/index.ts`),
 * like `access`, `authz`, `audit` and `actions`: the barrel is pulled into the PUBLIC storefront
 * bundle, and the price-editing guard is a Console concern with no business there (`SEC-201`,
 * canon §6 rule 7). The storefront reads a price; it never guards a change to one.
 *
 * Framework-free: no DB, no HTTP, no React, no `any`, and no float anywhere near the swing path.
 */

export { assertPricePositive, evaluatePriceChange } from './price-guard';
export type { GuardTrip, PriceGuardInput, PriceGuardVerdict } from './price-guard';

export { spellAmount } from './spell-amount';

export {
  PriceConfirmationInvalidError,
  PriceGuardTrippedError,
  PriceNotPositiveError,
  PriceReasonRequiredError,
  PriceRetypeMismatchError,
  PriceUnchangedError,
  StudioCooldownError,
  StudioLockedError,
} from './errors';
