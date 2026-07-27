import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

import type { RecoveryCodeCryptoPort, ScryptParams } from '@repo/core/authz';

/**
 * adapters/local/node-scrypt — the real implementation of `core/authz`'s
 * `RecoveryCodeCryptoPort` (phase 31a §2.3).
 *
 * "Local" is not a vendor: no SDK, no network call, no API key — this is the Node standard
 * library, and it lives under `adapters/` for exactly the reason `node-crypto.ts` does (phase
 * 14e §2D, phase 10C's ruling). `packages/core` compiles with `types: []` and `lib: ["ES2022"]`
 * so that a stray `process` cannot compile; it therefore cannot name `node:crypto`, and the KDF
 * has to arrive through a port. Hand-rolling scrypt inside `core/` was the alternative and is
 * exactly the cleverness canon §10 forbids on an auth-shaped path.
 *
 * Synchronous, like `node-crypto.ts`: a redemption walks the admin's ten live rows and compares
 * each in turn, and interleaving ten awaits buys nothing on a request that is already rate
 * limited to a handful per hour.
 *
 * NOTHING HERE EVER LOGS. Not the code, not the pepper, not the derived key, not on an error.
 */
export const nodeScrypt: RecoveryCodeCryptoPort = {
  randomBytes(byteLength: number): Uint8Array {
    return new Uint8Array(randomBytes(byteLength));
  },

  scrypt(password: string, salt: Uint8Array, params: ScryptParams): Uint8Array {
    // `maxmem` defaults to 32 MiB and N=16384,r=8 needs ~16 MiB, so the default is enough
    // today. It is passed explicitly with headroom so that raising N later fails in review
    // rather than at 2am in production (`ERR_CRYPTO_INVALID_SCRYPT_PARAMS`).
    const derived = scryptSync(password, salt, params.keyLengthBytes, {
      N: params.N,
      r: params.r,
      p: params.p,
      maxmem: 256 * params.N * params.r,
    });
    return new Uint8Array(derived);
  },

  timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
    // `timingSafeEqual` THROWS on a length mismatch, which would itself be a timing/behaviour
    // oracle for the caller. Different lengths are simply "not equal".
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  },
};
