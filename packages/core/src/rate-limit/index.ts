/**
 * core/rate-limit — the pure policy for every public write (phase 49B §2.1). Numbers and types
 * only; all I/O lives in each app's `lib/rate-limit.ts` and in `adapters/upstash/`.
 */
export {
  COUPON_DISTINCT_INVALID_CODE_BUCKET,
  couponDistinctInvalidCodeTripped,
  isWriteEndpoint,
  recordInvalidCouponCode,
  WRITE_ENDPOINTS,
  WRITE_LIMITS,
} from './policy';
export type { Breach, Bucket, BucketScope, EndpointPolicy, WriteEndpoint } from './policy';
