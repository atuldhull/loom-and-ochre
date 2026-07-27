import { DomainError } from '../errors';
import { CURRENCIES, serializeMoney } from '../money';
import type { Money } from '../money';

/**
 * core/audit/redact — the pure payload rules for `AuditLog.beforeJson` / `afterJson`.
 *
 * TWO JOBS, AND ONLY THESE TWO. It is called by `withAudit()` (32b) on the way into the
 * ledger, so redaction is the LEDGER'S discipline and never the caller's — a caller who
 * forgets is not a hole.
 *
 *   1. **`SEC-248` — never contains a secret.** No token, no session id, no passkey material,
 *      no credential, no recovery code, no pepper, no card data (we hold none), and no full
 *      PII payload "where a reference will do". Enforced by an EXPLICIT FIELD POLICY — a named
 *      list below that a stranger can read at 11pm — not by a regex guess at what looks
 *      sensitive. A redacted field serialises as the literal `'[redacted]'` and IS STILL
 *      PRESENT: a missing key and a redacted key mean different things to whoever reads the
 *      ledger, and only one of them says "we held this and chose not to write it down".
 *
 *   2. **Money serialisation (canon §6 rule 1).** Money crosses into jsonb as
 *      `{ minor: string, currency }` — never a float, never a JS `number`, and never a bare
 *      `bigint` handed to `JSON.stringify`, which throws. One serialiser, `core/money`'s, used
 *      by every caller because every caller comes through here.
 *
 * PURE. No Drizzle, no Next, no React, no `any`, no clock, no environment.
 */

/** The literal that stands in for a redacted value. Present, never dropped. */
export const REDACTED = '[redacted]' as const;

/**
 * THE FIELD POLICY, PART 1 — exact field names, matched case-insensitively.
 *
 * Grouped and commented so a maintainer can see WHY each entry is here and can add one
 * honestly. Matching is on the property name alone, at any depth, in any object.
 *
 * A name is here because writing its value into an append-only ledger that is retained
 * FOREVER (`SEC-249`) and can never be corrected (`SEC-246`) would be a permanent mistake.
 */
export const REDACTED_FIELD_NAMES: readonly string[] = [
  // --- Session and bearer material. A ledger row is not a place to keep a live key. ---
  'token',
  'tokenhash',
  'sessiontoken',
  'sessionid',
  'sessionhash',
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'bearertoken',
  'csrftoken',
  'authorizationheader',
  'cookie',
  'cookies',
  'setcookie',
  // The OAuth handshake's own values, named exactly. NOT the bare words `state` and `code`:
  // a domain object's `state` is a state machine's name and a domain error's `code` is
  // `PIECE_SOLD` — redacting either would blind the ledger to the thing it exists to record.
  'oauthstate',
  'oidcstate',
  'authorizationcode',
  'nonce',

  // --- WebAuthn / credential material. The blobs a stolen ledger would let someone replay. ---
  'passkey',
  'passkeyblob',
  'publickey',
  'credentialpublickey',
  'credentialid',
  'attestationobject',
  'clientdatajson',
  'authenticatordata',
  'signature',
  'challenge',

  // --- Recovery codes, peppers, hashes, passwords, OTPs. ---
  'recoverycode',
  'recoverycodes',
  'recoverycodehash',
  'codehash',
  'pepper',
  'salt',
  'secret',
  'clientsecret',
  'apikey',
  'privatekey',
  'password',
  'passwordhash',
  'otp',
  'otpcode',
  'otphash',

  // --- Card data. We hold none (SAQ A, AMENDMENT-01) — this row exists so that a future
  //     mistake is redacted rather than recorded, and so the policy states the rule out loud.
  'pan',
  'cardnumber',
  'cvv',
  'cvc',

  // --- Full PII payloads, "where a reference will do" (SEC-248). The Customer and Order rows
  //     still hold these; the ledger names the entity and keeps the fact of the change.
  'email',
  'emailaddress',
  'phone',
  'phonenumber',
  'dateofbirth',
  'addressline1',
  'addressline2',
  'postalcode',
  'postcode',
  'shippingaddresssnapshotjson',
  'billingaddresssnapshotjson',
];

/**
 * THE FIELD POLICY, PART 2 — four suffixes, and only four.
 *
 * This is the belt to part 1's braces, kept deliberately tiny so it stays readable and cannot
 * quietly swallow an ordinary field: `contentHash` and `orderNumber` survive, `stripeApiKey`
 * and `webhookSecret` do not. If you find yourself wanting a fifth, add the exact name above
 * instead — a list a stranger can read is worth more than a clever rule.
 */
export const REDACTED_FIELD_SUFFIXES: readonly string[] = ['token', 'secret', 'pepper', 'password'];

/** The JSON shape jsonb accepts. Nothing that reaches `beforeJson`/`afterJson` is outside it. */
export type AuditJsonValue =
  | string
  | number
  | boolean
  | null
  | readonly AuditJsonValue[]
  | { readonly [key: string]: AuditJsonValue };

/**
 * The payload could not be written down honestly — a bare `bigint` (Money that skipped
 * `core/money`), a `NaN`, a function, a cycle. It is a NAMED DOMAIN ERROR and it is THROWN,
 * not swallowed: `withAudit()` runs inside the caller's transaction, so this failure rolls the
 * mutation back (DM-05). A ledger row we could not write correctly must never become a ledger
 * row we wrote wrongly.
 */
export class AuditPayloadNotSerialisableError extends DomainError {
  /** Dotted path to the offending value, e.g. `after.priceMinor`. */
  public readonly path: string;

  constructor(path: string, what: string) {
    super('AUDIT_PAYLOAD_NOT_SERIALISABLE', `AuditLog payload at '${path}': ${what}`);
    this.path = path;
  }
}

/** Guard rail against a pathological structure blowing the stack inside a transaction. */
const MAX_DEPTH = 32;

export function isRedactedFieldName(name: string): boolean {
  const normalised = name.toLowerCase();
  if (REDACTED_FIELD_NAMES.includes(normalised)) return true;
  return REDACTED_FIELD_SUFFIXES.some((suffix) => normalised.endsWith(suffix));
}

/**
 * Is this a `core/money` Money? Structural, because `Money` is a plain readonly object and
 * there is no class to `instanceof`. Exactly two keys, a `bigint` minor and a known currency.
 */
function isMoney(value: object): value is Money {
  const keys = Object.keys(value);
  if (keys.length !== 2) return false;
  const candidate = value as { minor?: unknown; currency?: unknown };
  if (typeof candidate.minor !== 'bigint') return false;
  return (
    typeof candidate.currency === 'string' &&
    (CURRENCIES as readonly string[]).includes(candidate.currency)
  );
}

/**
 * Redact and serialise one payload for the ledger. `undefined` and `null` both become `null` —
 * jsonb has no `undefined`, and "there was no before" is an honest `null`.
 */
export function redactAuditPayload(value: unknown): AuditJsonValue | null {
  if (value === undefined || value === null) return null;
  return walk(value, 'root', 0, new Set<object>());
}

function walk(
  value: unknown,
  path: string,
  depth: number,
  seen: Set<object>,
): AuditJsonValue | null {
  if (depth > MAX_DEPTH) {
    throw new AuditPayloadNotSerialisableError(path, `nested deeper than ${MAX_DEPTH} levels`);
  }

  if (value === undefined || value === null) return null;

  switch (typeof value) {
    case 'string':
    case 'boolean':
      return value;

    case 'number':
      // NaN and ±Infinity become `null` under JSON.stringify, which is a silent lie in a
      // ledger. Refuse instead (canon §8, Error handling).
      if (!Number.isFinite(value)) {
        throw new AuditPayloadNotSerialisableError(path, `${String(value)} is not a finite number`);
      }
      return value;

    case 'bigint':
      // Canon §6 rule 1: money is a bigint PLUS a currency. A bare bigint has lost the half
      // that makes it money, and `JSON.stringify` would throw on it anyway. Use `Money`.
      throw new AuditPayloadNotSerialisableError(
        path,
        'a bare bigint has no currency — pass a Money ({ minor, currency }) instead (canon §6 rule 1)',
      );

    case 'function':
    case 'symbol':
      throw new AuditPayloadNotSerialisableError(path, `a ${typeof value} cannot be written down`);

    default:
      break;
  }

  // `typeof` above has already narrowed everything that is not an object away.
  const object = value;

  if (object instanceof Date) {
    if (Number.isNaN(object.getTime())) {
      throw new AuditPayloadNotSerialisableError(path, 'an invalid Date');
    }
    return object.toISOString();
  }

  if (seen.has(object)) {
    throw new AuditPayloadNotSerialisableError(path, 'a circular reference');
  }
  seen.add(object);
  try {
    if (Array.isArray(object)) {
      return object.map((entry, index) => walk(entry, `${path}[${index}]`, depth + 1, seen));
    }

    // Money is the one structural special case, and it happens BEFORE the field walk so that
    // `{ minor: 9007199254740993n, currency: 'INR' }` survives exactly, as a decimal string.
    if (isMoney(object)) {
      return serializeMoney(object);
    }

    const out: Record<string, AuditJsonValue | null> = {};
    for (const [key, entry] of Object.entries(object)) {
      // An absent key is not a redacted key. `undefined` means the caller never had a value,
      // so it stays absent; a redacted key is written, with `'[redacted]'` in it.
      if (entry === undefined) continue;
      out[key] = isRedactedFieldName(key)
        ? REDACTED
        : walk(entry, `${path}.${key}`, depth + 1, seen);
    }
    return out;
  } finally {
    seen.delete(object);
  }
}
