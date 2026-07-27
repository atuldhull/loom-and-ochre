import { createHash, createHmac } from 'node:crypto';

import type { HashPort } from '@repo/core';

/**
 * adapters/local/node-crypto — the real implementation of `core/spam`'s `HashPort`
 * (phase 14e §2D).
 *
 * "Local" is not a vendor: no SDK, no network call, no API key — this is the Node standard
 * library, and it lives under `adapters/` for the same reason `deterministic-embedding.ts`
 * does (phase 10C's ruling). `core/` is compiled with `types: []` and `lib: ["ES2022"]`, so it
 * has no `node:crypto` and no `crypto` global; the digest therefore HAS to arrive through a
 * port, and the alternative — hand-rolling SHA-256 inside `core/` — is exactly the cleverness
 * canon §10 forbids on an auth-shaped path.
 *
 * Synchronous by design: `core/spam/form-token.ts` issues a honeypot name during render and
 * verifies a signature during a server action, and neither wants an await for a 64-byte digest.
 */
export const nodeCryptoHash: HashPort = {
  hmacSha256Hex(key: string, message: string): string {
    return createHmac('sha256', key).update(message, 'utf8').digest('hex');
  },
  sha256Hex(message: string): string {
    return createHash('sha256').update(message, 'utf8').digest('hex');
  },
};
