/**
 * core/authz/webauthn-port — the PORT, and nothing else (phase 31a §2.3).
 *
 * TYPES AND AN INTERFACE. ZERO IMPLEMENTATION, ZERO DEPENDENCIES. `core/` never imports a
 * vendor SDK (canon §3, "Ports and adapters"), so `@simplewebauthn/*` appears in exactly one
 * place in this repository — `adapters/webauthn/simplewebauthn.ts`, which is PHASE 31c's file
 * and does not exist yet. If you are reading this because you want to add an import here: don't.
 *
 * Every method is async because a real verifier does asynchronous crypto; every one of them
 * RETURNS A RESULT rather than throwing for a business outcome (canon §8, Error handling) —
 * "that assertion did not verify" is an answer, not an exception.
 */

/** Base64url, as WebAuthn itself encodes credential ids. Never a raw buffer across the port. */
export type Base64Url = string;

export type WebAuthnRelyingParty = {
  /** `WEBAUTHN_RP_ID` — a registrable domain suffix of the origin, e.g. `admin.example.com`. */
  readonly rpId: string;
  /** `WEBAUTHN_RP_ORIGIN` — the exact origin the browser will report, scheme included. */
  readonly rpOrigin: string;
  /** `{{BRAND}}` (D3) — shown by the authenticator. Never hard-coded. */
  readonly rpName: string;
};

/** The stored half of a passkey — one `AdminCredential` row, as the domain sees it. */
export type StoredCredential = {
  readonly credentialId: Base64Url;
  readonly publicKey: Base64Url;
  /** WebAuthn's unsigned 32-bit signature counter. A DECREASE is a cloned-authenticator signal. */
  readonly signCount: number;
  readonly transports?: readonly string[];
};

export type RegistrationOptionsRequest = {
  readonly rp: WebAuthnRelyingParty;
  readonly adminUserId: string;
  /** Shown in the authenticator's account picker. Never a secret. */
  readonly displayName: string;
  /** Already-registered credentials, so the authenticator refuses to enrol itself twice. */
  readonly excludeCredentials: readonly StoredCredential[];
};

/** Opaque to `core/`: the JSON the browser hands to `navigator.credentials.create()`. */
export type RegistrationOptions = {
  readonly challenge: Base64Url;
  readonly optionsJson: Readonly<Record<string, unknown>>;
};

export type RegistrationVerificationRequest = {
  readonly rp: WebAuthnRelyingParty;
  /** The challenge we minted and stored in `factorsJson.pendingChallenge`. Single use. */
  readonly expectedChallenge: Base64Url;
  /** The `PublicKeyCredential` the browser produced, as JSON. Untrusted input. */
  readonly response: Readonly<Record<string, unknown>>;
};

export type RegistrationVerification =
  | {
      readonly verified: true;
      readonly credentialId: Base64Url;
      readonly publicKey: Base64Url;
      readonly signCount: number;
      readonly aaguid: string | null;
      readonly transports: readonly string[];
    }
  | { readonly verified: false; readonly reason: string };

export type AssertionOptionsRequest = {
  readonly rp: WebAuthnRelyingParty;
  /** The credentials this admin may assert with. Empty means "any discoverable credential". */
  readonly allowCredentials: readonly StoredCredential[];
};

export type AssertionOptions = {
  readonly challenge: Base64Url;
  readonly optionsJson: Readonly<Record<string, unknown>>;
};

export type AssertionVerificationRequest = {
  readonly rp: WebAuthnRelyingParty;
  readonly expectedChallenge: Base64Url;
  /** The stored row for the credential id the browser asserted with. */
  readonly credential: StoredCredential;
  readonly response: Readonly<Record<string, unknown>>;
};

export type AssertionVerification =
  | { readonly verified: true; readonly newSignCount: number }
  | { readonly verified: false; readonly reason: string };

export interface WebAuthnPort {
  createRegistrationOptions(request: RegistrationOptionsRequest): Promise<RegistrationOptions>;
  verifyRegistration(request: RegistrationVerificationRequest): Promise<RegistrationVerification>;
  createAssertionOptions(request: AssertionOptionsRequest): Promise<AssertionOptions>;
  verifyAssertion(request: AssertionVerificationRequest): Promise<AssertionVerification>;
}
