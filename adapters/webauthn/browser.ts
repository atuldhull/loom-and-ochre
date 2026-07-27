import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
} from '@simplewebauthn/browser';

/**
 * `adapters/webauthn/browser` — the BROWSER half of the same vendor seam (phase 31c §2.1).
 *
 * It exists so that `@simplewebauthn/*` is named in `adapters/` and nowhere else (canon §3), the
 * same rule the server half keeps. The console's client components import THESE names; they never
 * import the vendor.
 *
 * There is no logic here on purpose. Everything this file re-exports is a thin wrapper around
 * `navigator.credentials.create()` / `.get()` and the base64url encoding the WebAuthn JSON
 * dialect needs — the browser does the ceremony, and the server decides what it meant.
 */

/**
 * `PAGE-ADM-01`'s "This browser cannot use passkeys" state, answered by the platform rather than
 * by a user-agent string.
 */
export const passkeysAreAvailable = browserSupportsWebAuthn;

/** `navigator.credentials.create()`, in WebAuthn's JSON dialect. Throws if the user cancels. */
export const beginRegistrationCeremony = startRegistration;

/** `navigator.credentials.get()`, in WebAuthn's JSON dialect. Throws if the user cancels. */
export const beginAssertionCeremony = startAuthentication;

/**
 * The two options shapes the SERVER minted, named here so a client component can type the JSON
 * it received without naming the vendor. They are carried through untouched: the browser reads
 * them, the authenticator answers them, and the server compares the answer against the challenge
 * it kept. The copy in the response authorises nothing.
 */
export type RegistrationCeremonyOptions = Parameters<typeof startRegistration>[0]['optionsJSON'];
export type AssertionCeremonyOptions = Parameters<typeof startAuthentication>[0]['optionsJSON'];
