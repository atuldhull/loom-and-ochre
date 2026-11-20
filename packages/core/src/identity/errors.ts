import { DomainError } from '../errors';

/**
 * HUMAN_CODE_PREFIX_MISSING — thrown by db/human-codes.ts when the 'humanCodePrefix'
 * Setting row is missing, soft-deleted, or not a non-empty JSON string. There is
 * deliberately NO fallback to "LO": a silent fallback is how a placeholder brand prefix
 * ships to a shop that is not called PREETISINGHARTS (D3 / NN-07).
 */
export class HumanCodePrefixMissingError extends DomainError {
  public constructor() {
    super(
      'HUMAN_CODE_PREFIX_MISSING',
      "The 'humanCodePrefix' Setting row (scope GLOBAL) is missing or is not a non-empty string. " +
        'Human codes cannot be generated without it, and there is no default — restore the Setting row (D3).',
    );
  }
}

/**
 * HUMAN_CODE_MALFORMED — formatHumanCode() refuses to return a malformed customer-facing
 * code: an empty prefix, or an n that is not a positive safe integer, throws instead of
 * printing (DM-03: these codes go on emails, invoices and paper COAs).
 */
export class MalformedHumanCodeError extends DomainError {
  public constructor(detail: string) {
    super('HUMAN_CODE_MALFORMED', `Refusing to format a malformed human code: ${detail}`);
  }
}
