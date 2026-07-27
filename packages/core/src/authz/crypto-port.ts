/**
 * core/authz/crypto-port — the three primitives the recovery-code module needs from Node
 * (phase 31a §2.3).
 *
 * WHY A PORT AND NOT `import { scrypt } from 'node:crypto'`. `packages/core/tsconfig.json`
 * compiles with `lib: ["ES2022"]` and `types: []`, deliberately: `core/` is framework-free, and
 * if someone reaches for `process` or `document` in here it must not compile. It therefore
 * cannot name `node:crypto` and has no `crypto` global. Phase 14e hit exactly this and settled
 * it with `core/spam`'s `HashPort` + `adapters/local/node-crypto.ts`; this is the same seam,
 * with the same reasoning, for the same reason — hand-rolling scrypt inside `core/` is precisely
 * the cleverness canon §10 forbids on an auth-shaped path. "Local" is not a vendor: no SDK, no
 * network, no key.
 *
 * The phase file names `node:crypto`'s `scrypt`, `randomBytes` and `timingSafeEqual`. Those ARE
 * the three methods below; the only difference is that they arrive through an interface.
 */

/** scrypt's cost parameters. Recorded INSIDE the stored hash so an upgrade can be rolled out. */
export type ScryptParams = {
  /** CPU/memory cost. Must be a power of two. */
  readonly N: number;
  /** Block size. */
  readonly r: number;
  /** Parallelisation. */
  readonly p: number;
  /** Derived-key length in bytes. */
  readonly keyLengthBytes: number;
};

/**
 * The current parameters. `N = 16384, r = 8, p = 1` is Node's own default cost and the phase
 * file's stated shape; 64 bytes of output, 16 bytes of salt.
 *
 * Node's default `maxmem` is 32 MiB and this configuration needs ~16 MiB — raising `N` without
 * also raising `maxmem` is the classic way to make this throw in production only.
 */
export const RECOVERY_SCRYPT_PARAMS: ScryptParams = {
  N: 16384,
  r: 8,
  p: 1,
  keyLengthBytes: 64,
};

export const RECOVERY_SALT_BYTES = 16;

export interface RecoveryCodeCryptoPort {
  /** CSPRNG bytes. Never `Math.random`, at any strength, for any reason. */
  randomBytes(byteLength: number): Uint8Array;
  /** A SLOW KDF, never a bare digest — a recovery code is low-entropy by construction. */
  scrypt(password: string, salt: Uint8Array, params: ScryptParams): Uint8Array;
  /**
   * Constant-time equality. `false` when the lengths differ, never a throw — a caller that has
   * to catch an exception to learn "these are different lengths" has already leaked the length.
   */
  timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean;
}
