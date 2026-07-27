/**
 * core/authz — the pure admin authorisation kernel (phase 31a).
 *
 * REACHABLE ONLY VIA THE `"./authz"` SUBPATH: `import { evaluateAdminAction } from
 * '@repo/core/authz'`. Like `core/admin-auth`, it is DELIBERATELY ABSENT from the core barrel
 * (`packages/core/src/index.ts`): every storefront file that writes `import … from '@repo/core'`
 * pulls that module graph into the PUBLIC bundle, and admin action names in the public bundle
 * are exactly what `SEC-201` forbids and what `pnpm check:public-bundle` looks for.
 *
 * Framework-free like the rest of `core/`: no Next, no React, no ORM, no vendor SDK, no
 * `node:crypto` import, no env read, no clock and no `any`. The gate takes `now` as a parameter.
 */

export { evaluateAdminAction, stepUpIsFresh } from './admin-gate';
export type { AdminDenialCode, AdminPrincipal, GateDecision } from './admin-gate';

export {
  createIntentTokenService,
  INTENT_TOKEN_ACTION,
  INTENT_TOKEN_TTL_SECONDS,
} from './intent-token';
export type {
  IntentBindings,
  IntentTokenDeps,
  IntentTokenFailure,
  IntentTokenService,
  IntentVerifyResult,
  NoncePort,
} from './intent-token';

// Phase 33g — the lock-link token (the one credential-bearing alert link, SEC-241). Same signer as
// the price token, its own payload; burned in Postgres, not Redis.
export { createLockLinkTokenService, LOCK_LINK_ACTION } from './lock-link-token';
export type {
  LockLinkFailure,
  LockLinkTokenDeps,
  LockLinkTokenService,
  LockLinkVerifyResult,
} from './lock-link-token';

export {
  takePendingChallenge,
  WEBAUTHN_CHALLENGE_TTL_MS,
  withPasskeyFactor,
  withPendingChallenge,
  withoutPendingChallenge,
  withStepUp,
} from './ceremony';

export { isSignCountRegression } from './sign-count';

export type { RecoveryCodeCryptoPort, ScryptParams } from './crypto-port';
export { RECOVERY_SALT_BYTES, RECOVERY_SCRYPT_PARAMS } from './crypto-port';

export type { AdminFactors, AdminRole } from './factors';

export {
  ADMIN_SESSION_IDLE_MINUTES,
  BOOTSTRAP_ALLOWED,
  COOLDOWN_BLOCKED,
  GUARDED_ACTION_CLASSES,
  RECOVERY_COOLDOWN_HOURS,
  SETUP_ALLOWED,
} from './guarded-actions';
export type { AdminActionSpec, GuardedActionClass } from './guarded-actions';

export {
  ADMIN_SESSION_COOKIE_NAME,
  adminSessionClearedCookieValue,
  adminSessionCookieAttributes,
  adminSessionCookieValue,
  DENIED_FACTORS,
  ipPrefixKey,
  isNewDevice,
  parseAdminFactors,
  sessionHasDrifted,
  withoutStepUp,
} from './session';
export type { DeviceFingerprint } from './session';

export {
  generateRecoveryCodes,
  hashNewRecoveryCode,
  hashRecoveryCode,
  isWellFormedRecoveryCode,
  normalizeRecoveryCode,
  RECOVERY_CODE_COUNT,
  RECOVERY_CODE_ENTROPY_BITS,
  RECOVERY_CODE_SET_ENTROPY_BITS,
  verifyRecoveryCode,
} from './recovery-code';

export type {
  AssertionOptions,
  AssertionOptionsRequest,
  AssertionVerification,
  AssertionVerificationRequest,
  Base64Url,
  RegistrationOptions,
  RegistrationOptionsRequest,
  RegistrationVerification,
  RegistrationVerificationRequest,
  StoredCredential,
  WebAuthnPort,
  WebAuthnRelyingParty,
} from './webauthn-port';
