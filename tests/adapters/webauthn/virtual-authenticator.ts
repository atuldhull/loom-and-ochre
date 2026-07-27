import { createHash, createSign, generateKeyPairSync, type KeyObject } from 'node:crypto';

/**
 * A VIRTUAL WEBAUTHN AUTHENTICATOR, in about a hundred lines (phase 31c §6).
 *
 * It exists so that `adapters/webauthn/simplewebauthn.ts` can be tested against **real
 * ceremonies with real ECDSA signatures** rather than against a stubbed verifier. The three
 * properties 31c leans on hardest — the RP id is the admin host and NOT the apex (`SEC-216`),
 * user verification is required, and a `signCount` that does not increase is a cloned
 * authenticator — are all properties of bytes, and a fake that returned `{verified: true}` would
 * prove none of them.
 *
 * **It deliberately does not import `@simplewebauthn/*`.** The vendor's name belongs in
 * `adapters/` and nowhere else (canon §3), so the CBOR and COSE encoding below is written out —
 * it is a subset (small integers, byte strings, text strings, maps) and it is short enough to
 * read. If the test helper used the library's own encoder, a bug in that encoder would cancel
 * itself out and the spec would pass for the wrong reason.
 */

/* ---- The smallest CBOR encoder that can build an attestation object -------------------------- */

function head(majorType: number, value: number): Uint8Array {
  const major = majorType << 5;
  if (value < 24) return Uint8Array.from([major | value]);
  if (value < 0x100) return Uint8Array.from([major | 24, value]);
  if (value < 0x10000) return Uint8Array.from([major | 25, value >> 8, value & 0xff]);
  return Uint8Array.from([
    major | 26,
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ]);
}

function concat(...parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export type CborValue = number | string | Uint8Array | ReadonlyMap<CborValue, CborValue>;

export function cborEncode(value: CborValue): Uint8Array {
  if (typeof value === 'number') {
    // CBOR major type 0 is a non-negative integer; major type 1 is `-1 - n`.
    return value >= 0 ? head(0, value) : head(1, -value - 1);
  }
  if (typeof value === 'string') {
    const bytes = new TextEncoder().encode(value);
    return concat(head(3, bytes.length), bytes);
  }
  if (value instanceof Uint8Array) {
    return concat(head(2, value.length), value);
  }

  const entries = [...value.entries()];
  return concat(
    head(5, entries.length),
    ...entries.map(([k, v]) => concat(cborEncode(k), cborEncode(v))),
  );
}

/* ---- The authenticator ------------------------------------------------------------------------ */

const base64url = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64url');

const sha256 = (bytes: Uint8Array | string): Uint8Array =>
  new Uint8Array(createHash('sha256').update(bytes).digest());

/** WebAuthn's authenticator-data flag bits. */
const FLAG_USER_PRESENT = 0x01;
const FLAG_USER_VERIFIED = 0x04;
const FLAG_ATTESTED_CREDENTIAL_DATA = 0x40;

const AAGUID_BYTES = 16;
const CREDENTIAL_ID_BYTES = 32;

function signCountBytes(count: number): Uint8Array {
  return Uint8Array.from([
    (count >>> 24) & 0xff,
    (count >>> 16) & 0xff,
    (count >>> 8) & 0xff,
    count & 0xff,
  ]);
}

/** The uncompressed P-256 point, as the two 32-byte coordinates COSE wants. */
function coordinates(publicKey: KeyObject): { x: Uint8Array; y: Uint8Array } {
  const raw = new Uint8Array(publicKey.export({ format: 'der', type: 'spki' }));
  // An SPKI-encoded P-256 key ends with the 65-byte uncompressed point (0x04 || X || Y).
  const point = raw.subarray(raw.length - 65);
  return { x: point.subarray(1, 33), y: point.subarray(33, 65) };
}

export type VirtualAuthenticator = ReturnType<typeof createVirtualAuthenticator>;

export function createVirtualAuthenticator(options?: {
  /** `null` ⇒ the all-zero AAGUID: "this authenticator declines to say what it is". */
  readonly aaguid?: Uint8Array | null;
}) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const credentialIdBytes = sha256(String(Math.random()) + String(Date.now())).subarray(
    0,
    CREDENTIAL_ID_BYTES,
  );
  const aaguid = options?.aaguid ?? new Uint8Array(AAGUID_BYTES);

  function clientData(type: string, challenge: string, origin: string): Uint8Array {
    return new TextEncoder().encode(
      JSON.stringify({ type, challenge, origin, crossOrigin: false }),
    );
  }

  function authenticatorData(input: {
    rpId: string;
    flags: number;
    signCount: number;
    attested: boolean;
  }): Uint8Array {
    const base = concat(
      sha256(input.rpId),
      Uint8Array.from([input.flags]),
      signCountBytes(input.signCount),
    );
    if (!input.attested) return base;

    const cose = new Map<CborValue, CborValue>([
      [1, 2], // kty: EC2
      [3, -7], // alg: ES256
      [-1, 1], // crv: P-256
      [-2, coordinates(publicKey).x],
      [-3, coordinates(publicKey).y],
    ]);

    return concat(
      base,
      aaguid,
      Uint8Array.from([(credentialIdBytes.length >> 8) & 0xff, credentialIdBytes.length & 0xff]),
      credentialIdBytes,
      cborEncode(cose),
    );
  }

  return {
    credentialId: base64url(credentialIdBytes),

    /** A `navigator.credentials.create()` response, in WebAuthn's JSON dialect. */
    register(input: {
      readonly challenge: string;
      readonly origin: string;
      readonly rpId: string;
      readonly userVerified?: boolean;
      readonly signCount?: number;
    }): Record<string, unknown> {
      const flags =
        FLAG_USER_PRESENT |
        FLAG_ATTESTED_CREDENTIAL_DATA |
        ((input.userVerified ?? true) ? FLAG_USER_VERIFIED : 0);

      const authData = authenticatorData({
        rpId: input.rpId,
        flags,
        signCount: input.signCount ?? 0,
        attested: true,
      });
      const attestationObject = cborEncode(
        new Map<CborValue, CborValue>([
          ['fmt', 'none'],
          ['attStmt', new Map<CborValue, CborValue>()],
          ['authData', authData],
        ]),
      );

      const clientDataJSON = clientData('webauthn.create', input.challenge, input.origin);

      return {
        id: base64url(credentialIdBytes),
        rawId: base64url(credentialIdBytes),
        type: 'public-key',
        clientExtensionResults: {},
        response: {
          clientDataJSON: base64url(clientDataJSON),
          attestationObject: base64url(attestationObject),
          transports: ['internal'],
        },
      };
    },

    /** A `navigator.credentials.get()` response, signed for real. */
    assert(input: {
      readonly challenge: string;
      readonly origin: string;
      readonly rpId: string;
      readonly signCount: number;
      readonly userVerified?: boolean;
    }): Record<string, unknown> {
      const flags = FLAG_USER_PRESENT | ((input.userVerified ?? true) ? FLAG_USER_VERIFIED : 0);
      const authData = authenticatorData({
        rpId: input.rpId,
        flags,
        signCount: input.signCount,
        attested: false,
      });
      const clientDataJSON = clientData('webauthn.get', input.challenge, input.origin);
      const signed = concat(authData, sha256(clientDataJSON));
      const signature = new Uint8Array(
        createSign('SHA256').update(signed).sign({ key: privateKey, dsaEncoding: 'der' }),
      );

      return {
        id: base64url(credentialIdBytes),
        rawId: base64url(credentialIdBytes),
        type: 'public-key',
        clientExtensionResults: {},
        response: {
          clientDataJSON: base64url(clientDataJSON),
          authenticatorData: base64url(authData),
          signature: base64url(signature),
        },
      };
    },
  };
}
