import 'server-only';

import { createNonceStore } from '@repo/adapter-upstash/nonce-store';
import { createIntentTokenService } from '@repo/core/authz';

import { signIntent, timingSafeEqualHex } from './crypto';
import { consoleRedis } from './rate-limit-stores';

/**
 * apps/console/src/server/intent-token — the price-intent token service, WIRED (phase 33b).
 *
 * The pure factory (`core/authz`) bound to its three real ports: the `AUTH_SECRET` signer and the
 * constant-time compare (`./crypto`), and the single-use burn store over the console's one Upstash
 * client (`./rate-limit-stores`'s `consoleRedis` — reused, never a second client). `mint` (33b's
 * preview) touches only the signer; `verify` (33c's change) spends a nonce and, if the store is
 * unreachable, denies (fail closed) — the wiring is the same for both.
 */
export const intentTokenService = createIntentTokenService({
  sign: signIntent,
  timingSafeEqual: timingSafeEqualHex,
  noncePort: createNonceStore(consoleRedis),
});
