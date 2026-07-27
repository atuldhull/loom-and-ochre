import { DomainError } from '../errors';

/**
 * core/pricing/errors — the named domain errors of the price-change guard (phase 33a; canon §14.6,
 * PRD §24.4.4 `FR-STUDIO-090`).
 *
 * All EIGHT are defined now, though only the first three are thrown in 33a. Later sub-phases
 * (33b the intent token, 33c the `product.updatePrice` action, 33f the kill switch) import these
 * and MUST NOT invent their own — one code per failure, defined once, in the studio's plain
 * first-person voice (canon §8: never "an error occurred").
 *
 * Every one extends `core/errors.ts`'s `DomainError` — there is no second base class.
 */

/**
 * `priceMinor <= 0` — REFUSED, never guarded (§24.4.4 step 3(d), NN-12). The guard's three trips
 * are for a price that is *implausible*; a price of zero or less is not a price at all, so it never
 * reaches `evaluatePriceChange`. Enforced in exactly two places — `assertPricePositive` here and
 * `CHECK ("priceMinor" > 0)` at the database (phase 4b) — never a third.
 */
export class PriceNotPositiveError extends DomainError {
  public constructor(minor: bigint) {
    super(
      'PRICE_NOT_POSITIVE',
      `A price must be more than zero; got ${minor.toString()} minor units. Zero or less is refused, not guarded (§14.6 step 10).`,
    );
  }
}

/**
 * The new price equals the old one — there is nothing to save, and a "change" that changes nothing
 * must not spend a step-up, write a ledger row or fire an alert. The CODE is defined here; the
 * check that raises it lives in the `product.updatePrice` action (33c).
 */
export class PriceUnchangedError extends DomainError {
  public constructor() {
    super('PRICE_UNCHANGED', 'That is the price it is already set to, so there is nothing to change.');
  }
}

/**
 * The guard tripped (swing / digit-count / below cost floor) and the caller has not confirmed by
 * re-typing. Carries the verdict's own copy so the surface can show exactly what tripped. Defined
 * here; thrown by the action (33c) when a guarded change arrives without a valid re-type.
 */
export class PriceGuardTrippedError extends DomainError {
  public constructor(message: string) {
    super('PRICE_GUARD_TRIPPED', message);
  }
}

/** The confirmation the caller sent does not correspond to the change being made (33b/33c). */
export class PriceConfirmationInvalidError extends DomainError {
  public constructor() {
    super(
      'PRICE_CONFIRMATION_INVALID',
      "That confirmation doesn't match this change — start the price edit again.",
    );
  }
}

/** The re-typed amount does not equal the new price the caller is trying to set (33c). */
export class PriceRetypeMismatchError extends DomainError {
  public constructor() {
    super(
      'PRICE_RETYPE_MISMATCH',
      "The amount you re-typed doesn't match the new price — please type the exact new price to confirm.",
    );
  }
}

/** A guarded price change arrived without the mandatory reason (33c). */
export class PriceReasonRequiredError extends DomainError {
  public constructor() {
    super('PRICE_REASON_REQUIRED', 'Please add a short reason for this price change.');
  }
}

/** The studio is locked (the kill switch is on) — no price may change until it is unlocked (33f). */
export class StudioLockedError extends DomainError {
  public constructor() {
    super('STUDIO_LOCKED', 'Price changes are paused right now. Unlock the studio to make this change.');
  }
}

/** A cool-down window is open after a burst of changes; the next change waits it out (33f). */
export class StudioCooldownError extends DomainError {
  public constructor() {
    super('STUDIO_COOLDOWN', 'You have changed prices a lot just now, so this is paused for a short while.');
  }
}
