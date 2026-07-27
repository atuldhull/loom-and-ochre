import type { HashPort } from './ports';

/**
 * core/spam/formToken — the hashed honeypot and the timing check (phase 14e §2D; PRD §19.11.2,
 * SEC-007, FR-BRD-002).
 *
 * Two independent, invisible spam controls, neither of which asks the human for anything:
 *
 *  1. **The hashed honeypot.** The hidden field's NAME is `HMAC(pepper, formId + dayBucket)`,
 *     truncated — so it ROTATES every UTC day and differs per form. A bot cannot hard-code
 *     `name="website"` because there is no stable name to hard-code. A filled honeypot is a
 *     SILENT DROP (§19.11.2: the caller returns a 200 so the bot learns nothing).
 *  2. **The timing check.** The token carries a SIGNED render timestamp. Under 1.5 s from
 *     render is not a human (§19.11.2). Older than 24 h is a stale tab, not an attack — the
 *     caller re-issues rather than accusing anyone.
 *
 * WCAG 2.2 3.3.8 is satisfied by there being NO test at all: nothing visual, nothing cognitive,
 * nothing to solve, nothing a screen-reader user can fail (§5.1.24 "No CAPTCHA").
 *
 * The pepper is a server-only secret (`FORM_HONEYPOT_PEPPER`) and `core/` may not read env, so
 * the module is a FACTORY. `createFormTokenService(hash, pepper).issueFormToken` /
 * `.verifyFormToken` have exactly the signatures phase 14e §2D specifies.
 */

/** Bumped only if the token's wire format changes; an old version verifies as TOKEN_INVALID. */
export const FORM_TOKEN_VERSION = 'v1';

/** §19.11.2: "a form submitted in under 1.5 seconds from render is treated as a bot". */
export const FORM_TOKEN_MIN_AGE_MS = 1_500;

/** A stale tab, not an attack. The caller re-renders the form; it never accuses the visitor. */
export const FORM_TOKEN_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** The honeypot name rotates on this bucket — one UTC day, the same unit as the max age. */
export const HONEYPOT_DAY_BUCKET_MS = 24 * 60 * 60 * 1000;

/** Truncation lengths. 16 hex = 64 bits of name, 32 hex = 128 bits of signature — ample here. */
export const HONEYPOT_NAME_HEX_LENGTH = 16;
export const FORM_TOKEN_SIGNATURE_HEX_LENGTH = 32;

export type FormToken = {
  /** The hidden field's `name` for TODAY. 14f renders it off-screen, never `display:none` only. */
  readonly fieldName: string;
  /** Rendered into a hidden input the visitor never sees and never has to understand. */
  readonly token: string;
};

export type FormTokenRejectionReason =
  'HONEYPOT_FILLED' | 'TOO_FAST' | 'TOKEN_EXPIRED' | 'TOKEN_INVALID';

export type FormTokenVerdict =
  { readonly ok: true } | { readonly ok: false; readonly reason: FormTokenRejectionReason };

export interface FormTokenService {
  /** Called at RENDER. `now` is the server clock — never a client-supplied time. */
  issueFormToken(formId: string, now: Date): FormToken;

  /** Called at SUBMIT, on the server, before anything is written. */
  verifyFormToken(
    formId: string,
    token: string,
    honeypotValue: string,
    now: Date,
  ): FormTokenVerdict;

  /**
   * The honeypot name for an arbitrary instant. Exposed because a form rendered at 23:59:59
   * and submitted at 00:00:01 crosses a day bucket: the submit handler must look the field up
   * under the name that was RENDERED, which is the one derived from the token's own issue
   * time — never from `now`. `honeypotFieldNameForToken` does that lookup safely.
   */
  honeypotFieldName(formId: string, at: Date): string;

  /** The rendered honeypot name for a given token, or `null` if the token is unreadable. */
  honeypotFieldNameForToken(formId: string, token: string): string | null;
}

/** The signed payload. Changing this string invalidates every outstanding token — deliberately. */
function signaturePayload(formId: string, issuedAtMs: number): string {
  return `formtoken:${FORM_TOKEN_VERSION}:${formId}:${issuedAtMs}`;
}

function honeypotPayload(formId: string, dayBucket: number): string {
  return `honeypot:${FORM_TOKEN_VERSION}:${formId}:${dayBucket}`;
}

/**
 * A length-independent, value-independent comparison. The signature is public-length hex, so
 * this is belt-and-braces rather than load-bearing — but a signature comparison that short-
 * circuits on the first differing character is the kind of thing that gets copied into a place
 * where it does matter (canon §10: no cleverness on the auth path, and no bad habits either).
 */
export function timingSafeEqual(a: string, b: string): boolean {
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (a.charCodeAt(index) || 0) ^ (b.charCodeAt(index) || 0);
  }
  return difference === 0;
}

/** `v1.<issuedAtMs>.<sig>` → its parts, or `null` when the shape itself is wrong. */
export function parseFormToken(
  token: string,
): { readonly issuedAtMs: number; readonly signature: string } | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [version, issuedAtRaw, signature] = parts;
  if (version !== FORM_TOKEN_VERSION) return null;
  if (issuedAtRaw === undefined || signature === undefined) return null;
  // Deliberately strict: only digits. `Number('1e3')` and `Number(' 12 ')` both parse, and a
  // token is machine-written — there is no reason to be generous with it.
  if (!/^\d+$/.test(issuedAtRaw)) return null;
  const issuedAtMs = Number(issuedAtRaw);
  if (!Number.isSafeInteger(issuedAtMs)) return null;
  return { issuedAtMs, signature };
}

export function createFormTokenService(hash: HashPort, pepper: string): FormTokenService {
  function fieldNameAtMs(formId: string, atMs: number): string {
    const dayBucket = Math.floor(atMs / HONEYPOT_DAY_BUCKET_MS);
    const digest = hash.hmacSha256Hex(pepper, honeypotPayload(formId, dayBucket));
    // A leading letter keeps the name a valid, unremarkable-looking form field everywhere.
    return `f${digest.slice(0, HONEYPOT_NAME_HEX_LENGTH)}`;
  }

  function sign(formId: string, issuedAtMs: number): string {
    return hash
      .hmacSha256Hex(pepper, signaturePayload(formId, issuedAtMs))
      .slice(0, FORM_TOKEN_SIGNATURE_HEX_LENGTH);
  }

  return {
    issueFormToken(formId, now) {
      const issuedAtMs = now.getTime();
      return {
        fieldName: fieldNameAtMs(formId, issuedAtMs),
        token: `${FORM_TOKEN_VERSION}.${issuedAtMs}.${sign(formId, issuedAtMs)}`,
      };
    },

    verifyFormToken(formId, token, honeypotValue, now) {
      // The honeypot is checked FIRST and on its own: a filled honeypot is a decision about the
      // submitter, not about the token, and §19.11.2 wants that drop to be silent regardless of
      // whatever else is wrong with the payload.
      if (honeypotValue.trim() !== '') return { ok: false, reason: 'HONEYPOT_FILLED' };

      const parsed = parseFormToken(token);
      if (parsed === null) return { ok: false, reason: 'TOKEN_INVALID' };
      if (!timingSafeEqual(parsed.signature, sign(formId, parsed.issuedAtMs))) {
        // Also the branch a token issued for ANOTHER formId lands in — the formId is signed.
        return { ok: false, reason: 'TOKEN_INVALID' };
      }

      const ageMs = now.getTime() - parsed.issuedAtMs;
      // A token from the future is a forgery or a broken clock; either way we do not trust it.
      if (ageMs < 0) return { ok: false, reason: 'TOKEN_INVALID' };
      if (ageMs > FORM_TOKEN_MAX_AGE_MS) return { ok: false, reason: 'TOKEN_EXPIRED' };
      if (ageMs < FORM_TOKEN_MIN_AGE_MS) return { ok: false, reason: 'TOO_FAST' };
      return { ok: true };
    },

    honeypotFieldName(formId, at) {
      return fieldNameAtMs(formId, at.getTime());
    },

    honeypotFieldNameForToken(formId, token) {
      const parsed = parseFormToken(token);
      if (parsed === null) return null;
      return fieldNameAtMs(formId, parsed.issuedAtMs);
    },
  };
}
