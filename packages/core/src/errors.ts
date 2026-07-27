/**
 * The base of every named domain error (canon §8, Error handling): a stable `code` a caller
 * can switch on, a message a maintainer can read at 11pm. Never a bare `throw new Error`.
 *
 * Phase 1 was told not to invent the taxonomy; it starts here, in Phase 3, with the money
 * errors. Later phases add their own codes (PIECE_SOLD, CURRENCY_UNPRICED, STALE_VERSION, …).
 *
 * `Object.setPrototypeOf(this, new.target.prototype)` keeps `instanceof` truthful after
 * transpilation targets where subclassing built-ins breaks the prototype chain.
 */
export abstract class DomainError extends Error {
  public readonly code: string;

  protected constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = new.target.name;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
