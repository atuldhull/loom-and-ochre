import { DomainError } from '../errors';

/**
 * `CatalogRepository.getEditionAvailability` returns a non-nullable reading (the port is
 * pinned by phase 4d §2.1): an Edition id reaches it from a Product row we already hold, so
 * asking about an Edition that does not exist — or is soft-deleted (DM-04) — is a caller
 * bug, not a business outcome like a missing currency row. Named, so the caller can switch
 * on the code instead of parsing a message (canon §8, Error handling).
 */
export class EditionNotFoundError extends DomainError {
  constructor(editionId: string) {
    super('EDITION_NOT_FOUND', `No live Edition exists with id ${editionId}.`);
  }
}

/**
 * D1 / canon §8.2 #41: a price in a currency either exists as ONE `VariantPrice` row or does
 * not exist — there is no FX conversion and no fallback at display time. A listing surface
 * that finds no row for the display currency raises THIS, never `?? 0` and never `!`:
 * a silent zero price is the worst possible failure (phase 7B §2.3). An INR row is mandatory
 * for every variant (`trg_variant_has_inr_price`), so with the phase-26 switcher unbuilt this
 * error is unreachable in production — it exists so the missing-row branch is named, not
 * papered over.
 */
export class CurrencyUnpricedError extends DomainError {
  constructor(variantId: string, currency: string) {
    super(
      'CURRENCY_UNPRICED',
      `No live VariantPrice row exists for variant ${variantId} in ${currency}.`,
    );
  }
}

/**
 * Phase 9a §2.3: a MADE_TO_ORDER Product whose ledger shows no month with a free slot inside
 * `Setting.mtoHorizonMonths` cannot be promised a date — and a guessed date is exactly what
 * LT-7 forbids. The §11.5.4 waitlist-only presentation that ANSWERS this state is phase 36's;
 * until then the read model throws THIS rather than inventing a month. The seed never
 * contains such a fixture.
 */
/**
 * Phase 13a §2.6: the member-grid query failed (a driver error, a dead pool — an
 * infrastructure outcome, not a business one). Named so the collection page can render the
 * honest in-grid error region ("Try again" — a plain link to the same URL) while the
 * editorial band stays up, instead of parsing a driver message or 500ing the whole page.
 */
export class CollectionMembersUnavailableError extends DomainError {
  constructor(collectionId: string, cause?: unknown) {
    super(
      'COLLECTION_MEMBERS_UNAVAILABLE',
      `The members of Collection ${collectionId} could not be read.`,
    );
    this.cause = cause;
  }
}

export class MtoHorizonExhaustedError extends DomainError {
  constructor(productId: string, horizonMonths: number) {
    super(
      'MTO_HORIZON_EXHAUSTED',
      `Product ${productId} has no made-to-order capacity within ${String(horizonMonths)} months.`,
    );
  }
}
