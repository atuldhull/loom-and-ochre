import type {
  AssertionOptions,
  AssertionOptionsRequest,
  AssertionVerification,
  AssertionVerificationRequest,
  RegistrationOptions,
  RegistrationOptionsRequest,
  RegistrationVerification,
  RegistrationVerificationRequest,
  StoredCredential,
  WebAuthnPort,
} from '@repo/core/authz';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { isoBase64URL } from '@simplewebauthn/server/helpers';
import type {
  AuthenticationResponseJSON,
  AuthenticatorTransportFuture,
  RegistrationResponseJSON,
} from '@simplewebauthn/server';

/**
 * `adapters/webauthn/simplewebauthn` — the ONE implementation of `core/authz`'s `WebAuthnPort`
 * (phase 31c §2.1; `SEC-215`, `SEC-216`).
 *
 * **THE VENDOR'S NAME APPEARS HERE AND IN `./browser.ts`, AND NOWHERE ELSE** (canon §3, ports
 * and adapters). `core/` never imports it; `apps/console` imports the port's shape and this
 * module's factory, never `@simplewebauthn/*` directly.
 *
 * THREE RULES THIS FILE EXISTS TO KEEP:
 *
 * 1. **`rpID` is the ADMIN HOST, never the apex registrable domain** (`SEC-216`). A passkey
 *    scoped to `{{BRAND}}.com` could be asserted from a compromised `www.`; one scoped to
 *    `admin.{{BRAND}}.com` cannot. The value is `WEBAUTHN_RP_ID` and it is passed in — this file
 *    reads no environment.
 * 2. **`userVerification: 'required'`, always.** A passkey that did not ask for a fingerprint,
 *    a face or a PIN is a bearer token on a stolen phone, and `SEC-231` leans on the assertion
 *    being a *human* act that script cannot forge.
 * 3. **A business outcome is a RESULT, never an exception.** "That assertion did not verify" is
 *    an answer. Every throw from the library is caught and turned into
 *    `{ verified: false, reason }`, where `reason` is one of this file's own fixed codes — never
 *    the library's message, which can quote the response it was handed.
 *
 * **Nothing here logs.** A challenge is a nonce and a credential id is an identifier, and
 * neither ever reaches a log line, an error message or an `AuditLog` payload.
 */

/** The fixed reason codes. They are for OUR ledger and OUR branching — never shown to a human. */
export const WEBAUTHN_REASON = Object.freeze({
  /** The library refused the response: bad signature, wrong origin, wrong RP id, no UV flag. */
  VERIFICATION_FAILED: 'VERIFICATION_FAILED',
  /** The response was not shaped like a WebAuthn response at all. */
  MALFORMED_RESPONSE: 'MALFORMED_RESPONSE',
});

/**
 * `attestation: 'none'` (§2.1). We do not want an attestation certificate: it is a hardware
 * identifier we would then have to store, justify and delete, and it buys a single-owner shop
 * nothing. The AAGUID we DO keep comes from the authenticator data, not from an attestation
 * statement, and it is what `PAGE-ADM-02`'s "both passkeys live on the same phone" warning reads.
 */
const ATTESTATION = 'none';

/** 60 s, the same number `PAGE-ADM-01`'s "Waiting for your passkey…" state times out on. */
const CEREMONY_TIMEOUT_MS = 60_000;

/** The all-zero AAGUID: "this authenticator declines to say what it is". */
const ANONYMOUS_AAGUID = /^[0-]+$/;

function toTransports(transports: readonly string[] | undefined): AuthenticatorTransportFuture[] {
  // The authenticator's own claim about how it can be reached. It is a hint to the browser, not
  // a security control, so an unrecognised value is carried through rather than refused.
  return [...(transports ?? [])] as AuthenticatorTransportFuture[];
}

function toDescriptors(credentials: readonly StoredCredential[]) {
  return credentials.map((credential) => ({
    id: credential.credentialId,
    transports: toTransports(credential.transports),
  }));
}

export function createSimpleWebAuthnPort(): WebAuthnPort {
  return {
    async createRegistrationOptions(
      request: RegistrationOptionsRequest,
    ): Promise<RegistrationOptions> {
      const options = await generateRegistrationOptions({
        rpName: request.rp.rpName,
        // SEC-216. The caller passes `WEBAUTHN_RP_ID`, which is the admin host.
        rpID: request.rp.rpId,
        userName: request.displayName,
        userDisplayName: request.displayName,
        // The `AdminUser.id` as bytes: the authenticator stores it inside a discoverable
        // credential, and a UUID string is a stable, non-secret handle for the one owner.
        userID: new TextEncoder().encode(request.adminUserId),
        attestationType: ATTESTATION,
        timeout: CEREMONY_TIMEOUT_MS,
        // So the authenticator refuses to enrol itself twice and the browser says so plainly.
        excludeCredentials: toDescriptors(request.excludeCredentials),
        authenticatorSelection: {
          // A discoverable credential, so `/signin` can offer the passkey without first asking
          // who she is — there is exactly one owner and no username to type.
          residentKey: 'required',
          userVerification: 'required',
        },
      });

      return { challenge: options.challenge, optionsJson: { ...options } };
    },

    async verifyRegistration(
      request: RegistrationVerificationRequest,
    ): Promise<RegistrationVerification> {
      let result;
      try {
        result = await verifyRegistrationResponse({
          response: request.response as unknown as RegistrationResponseJSON,
          // The challenge WE minted and stored server-side. It is never read from the client.
          expectedChallenge: request.expectedChallenge,
          expectedOrigin: request.rp.rpOrigin,
          expectedRPID: request.rp.rpId,
          requireUserVerification: true,
        });
      } catch {
        // The library throws for a malformed response as readily as for a hostile one. Both are
        // the same answer here, and the message it would have given us can quote the payload.
        return { verified: false, reason: WEBAUTHN_REASON.MALFORMED_RESPONSE };
      }

      if (!result.verified) {
        return { verified: false, reason: WEBAUTHN_REASON.VERIFICATION_FAILED };
      }

      const { credential, aaguid } = result.registrationInfo;
      return {
        verified: true,
        credentialId: credential.id,
        publicKey: isoBase64URL.fromBuffer(credential.publicKey),
        signCount: credential.counter,
        // Recording an anonymous AAGUID as `null` keeps `PAGE-ADM-02`'s same-device warning
        // honest: two authenticators that both declined to identify themselves are not evidence
        // that both passkeys live on the same phone.
        aaguid: ANONYMOUS_AAGUID.test(aaguid) ? null : aaguid,
        transports: credential.transports ?? [],
      };
    },

    async createAssertionOptions(request: AssertionOptionsRequest): Promise<AssertionOptions> {
      const options = await generateAuthenticationOptions({
        rpID: request.rp.rpId,
        allowCredentials: toDescriptors(request.allowCredentials),
        timeout: CEREMONY_TIMEOUT_MS,
        userVerification: 'required',
      });

      return { challenge: options.challenge, optionsJson: { ...options } };
    },

    async verifyAssertion(request: AssertionVerificationRequest): Promise<AssertionVerification> {
      let result;
      try {
        result = await verifyAuthenticationResponse({
          response: request.response as unknown as AuthenticationResponseJSON,
          expectedChallenge: request.expectedChallenge,
          expectedOrigin: request.rp.rpOrigin,
          expectedRPID: request.rp.rpId,
          credential: {
            id: request.credential.credentialId,
            publicKey: isoBase64URL.toBuffer(request.credential.publicKey),
            // DELIBERATELY ZERO, and this is the one line in this file worth an argument.
            //
            // The library's own counter check THROWS when `newCounter <= stored` and stored is
            // non-zero — which would collapse "a cloned authenticator" into the same outcome as
            // "a bad signature", and 31c has to tell them apart: one is a wrong answer, the
            // other revokes the session and raises an alert. So the counter rule is applied
            // ONCE, by the caller, through `core/authz`'s pure `isSignCountRegression` on the
            // `newSignCount` returned below. That rule is no weaker than the library's — it
            // refuses equality too — and it has its own test matrix.
            counter: 0,
            transports: toTransports(request.credential.transports),
          },
          requireUserVerification: true,
        });
      } catch {
        return { verified: false, reason: WEBAUTHN_REASON.MALFORMED_RESPONSE };
      }

      if (!result.verified) {
        return { verified: false, reason: WEBAUTHN_REASON.VERIFICATION_FAILED };
      }

      return { verified: true, newSignCount: result.authenticationInfo.newCounter };
    },
  };
}
