/**
 * core/spam/ports — the two seams `core/spam` needs from the outside world (phase 14e §2C/§2D).
 *
 * `core/` is framework-free and has `types: []` in its tsconfig, so it cannot name `node:crypto`
 * and has no `crypto` global. That is deliberate (canon §3), and it is why the hash is a PORT:
 * the pure windowing, token and honeypot logic lives here and is unit-testable with a fake digest,
 * while the real digest lives in `adapters/local/node-crypto.ts` — "local" is not a vendor (the
 * same ruling phase 10C made for the deterministic embedding adapter).
 *
 * Hand-rolling SHA-256 inside `core/` was the alternative and was refused: canon §10 forbids
 * cleverness on the auth-shaped path, and a hand-written digest is exactly that.
 */

/** A synchronous digest seam. Node's `crypto` is synchronous, so nothing here needs a promise. */
export interface HashPort {
  /** Lowercase hex HMAC-SHA-256 of `message` under `key`. */
  hmacSha256Hex(key: string, message: string): string;
  /** Lowercase hex SHA-256 of `message`. */
  sha256Hex(message: string): string;
}

/**
 * One rate-limit counter tier. `increment` returns the NEW count for `bucketKey` inside the
 * fixed window that starts at `windowStartMs`, and THROWS when the tier is unreachable — the
 * two-tier limiter (rate-limit.ts) reads a throw as "this tier is down, try the next one".
 * A tier that swallows its own failure and returns `0` would wave a write through, which
 * constraint 6 forbids absolutely.
 */
export interface CounterStore {
  /** For the degradation record: which tier answered ("upstash" / "postgres"). Never a secret. */
  readonly name: string;
  increment(bucketKey: string, windowStartMs: number, windowMs: number): Promise<number>;
}
