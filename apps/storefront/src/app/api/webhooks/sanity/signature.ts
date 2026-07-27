import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * The Sanity webhook signature — verified before the body is ever parsed (phase 12C §2 step 1).
 *
 * This module is PURE: it reads no environment, no clock and no request — the caller supplies
 * the raw body, the header, the secret and `nowMs`. That is what makes it the reusable core of
 * the pattern phase 23 (payments) copies: a webhook's one real security control is its
 * signature, and the signature check must be constant-time and must fail closed.
 *
 * Sanity signs `${t}.${rawBody}` with HMAC-SHA256 and sends the header
 * `sanity-webhook-signature: t=<unix-seconds>,v1=<base64url-hmac>`. We recompute the HMAC over
 * the RAW bytes we received (never a re-serialised body — the bytes would differ and every
 * signature would fail) and compare with `crypto.timingSafeEqual`.
 *
 * The secret NEVER appears in a return value, a `reason`, a log line or an error — only the
 * boolean verdict and a safe, secret-free reason leave this function (§4 rule 3).
 */

/** Sanity's replay window: a signed timestamp more than five minutes from now is rejected. */
const REPLAY_TOLERANCE_MS = 5 * 60 * 1000;

/** A safe, secret-free reason for a rejection — every one of these maps to a 401 at the route. */
export type SignatureFailureReason =
  | 'missing-header'
  | 'malformed-header'
  | 'bad-timestamp'
  | 'stale-timestamp'
  | 'bad-length'
  | 'mismatch';

export type SignatureVerdict =
  { readonly ok: true } | { readonly ok: false; readonly reason: SignatureFailureReason };

type ParsedHeader = { readonly t: number; readonly v1: string };

/**
 * Split `t=<seconds>,v1=<base64url>` into its parts. Returns `null` for anything that is not
 * exactly that shape — a missing part, a non-numeric `t`, or an empty `v1`.
 */
export function parseSignatureHeader(header: string): ParsedHeader | null {
  let t: string | undefined;
  let v1: string | undefined;

  for (const part of header.split(',')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (key === 't') t = value;
    else if (key === 'v1') v1 = value;
  }

  if (t === undefined || v1 === undefined || v1.length === 0) return null;

  // `Number` on a stray string yields NaN; only a clean integer count of seconds is a timestamp.
  const seconds = Number(t);
  if (!Number.isInteger(seconds) || seconds <= 0) return null;

  return { t: seconds, v1 };
}

/**
 * The whole verification. A malformed/missing header, a stale timestamp, a wrong-length `v1`
 * and a wrong signature are ALL failures — none of them throws, and none of them is a 500.
 *
 * `timingSafeEqual` throws a `RangeError` on unequal-length buffers, so we length-check the
 * decoded digests FIRST and treat a mismatch as a failed verification (§2 step 1). Comparing
 * the DECODED bytes (not the base64url text) means a `v1` that decodes to the wrong number of
 * bytes is caught here, as `bad-length`, never as a crash.
 */
export function verifyWebhookSignature(input: {
  readonly rawBody: string;
  readonly header: string | null;
  readonly secret: string;
  readonly nowMs: number;
}): SignatureVerdict {
  const { rawBody, header, secret, nowMs } = input;

  if (header === null || header.length === 0) return { ok: false, reason: 'missing-header' };

  const parsed = parseSignatureHeader(header);
  if (parsed === null) return { ok: false, reason: 'malformed-header' };

  if (Math.abs(nowMs - parsed.t * 1000) > REPLAY_TOLERANCE_MS) {
    return { ok: false, reason: 'stale-timestamp' };
  }

  const expected = createHmac('sha256', secret).update(`${parsed.t}.${rawBody}`).digest();
  const provided = decodeBase64Url(parsed.v1);

  // Wrong byte length is a failed verification, never a RangeError from timingSafeEqual.
  if (provided === null || provided.length !== expected.length) {
    return { ok: false, reason: 'bad-length' };
  }

  if (!timingSafeEqual(expected, provided)) return { ok: false, reason: 'mismatch' };

  return { ok: true };
}

/** Decode a base64url string to bytes; `null` if it is not valid base64url. */
function decodeBase64Url(value: string): Buffer | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  return Buffer.from(value, 'base64url');
}
