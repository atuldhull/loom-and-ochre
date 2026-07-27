/**
 * core/spam — the spam defence for the public forms (phase 14e §2C/§2D; SEC-007, FR-BRD-002).
 * Framework-free: no React, no Next, no ORM type, no vendor SDK, no `any`.
 */

export {
  createFormTokenService,
  FORM_TOKEN_MAX_AGE_MS,
  FORM_TOKEN_MIN_AGE_MS,
  FORM_TOKEN_SIGNATURE_HEX_LENGTH,
  FORM_TOKEN_VERSION,
  HONEYPOT_DAY_BUCKET_MS,
  HONEYPOT_NAME_HEX_LENGTH,
  parseFormToken,
  timingSafeEqual,
} from './form-token';
export type {
  FormToken,
  FormTokenRejectionReason,
  FormTokenService,
  FormTokenVerdict,
} from './form-token';

export { NoopChallenge } from './challenge';
export type { ChallengePort, ChallengeSignals, ChallengeVerdict } from './challenge';

export {
  createRateLimiter,
  DAY_MS,
  emailBucketKey,
  emailFingerprint,
  ENQUIRY_ACTION,
  ENQUIRY_EMAIL_WINDOW,
  ENQUIRY_IP_WINDOW,
  ENQUIRY_SHARED_IP_WINDOW,
  HOUR_MS,
  ipBucketKey,
  ipWindowFor,
  normalizeEmail,
  RateLimitExceededError,
  RateLimiterUnavailableError,
  retryAfterSeconds,
  UNKNOWN_IP,
  windowStartMs,
} from './rate-limit';
export type {
  RateLimitAllowance,
  RateLimitBreachAudit,
  RateLimiter,
  RateLimiterDeps,
  RateLimitScope,
  RateLimitWindow,
} from './rate-limit';

export type { CounterStore, HashPort } from './ports';
