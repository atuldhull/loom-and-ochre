import { createSimpleWebAuthnPort } from '@repo/adapter-webauthn/simplewebauthn';
import type { WebAuthnRelyingParty } from '@repo/core/authz';
import { describe, expect, it } from 'vitest';

import { createVirtualAuthenticator } from './virtual-authenticator';

/**
 * Phase 31c §6 — the WebAuthn adapter, against a REAL virtual authenticator that signs with a
 * real P-256 key (`./virtual-authenticator.ts`).
 *
 * **Nothing here is stubbed.** Every "verified" below is a signature the adapter actually
 * checked, over authenticator data the adapter actually parsed, against the RP id hash the
 * adapter actually compared — which is the only way `SEC-216` can be proven rather than asserted.
 *
 * **The `signCount` regression matrix lives in `tests/core/authz/sign-count.test.ts`**, because
 * the rule lives in `core/authz/sign-count.ts`: the adapter hands the library `counter: 0` on
 * purpose, so that a cloned authenticator and a bad signature are two answers rather than one
 * exception. What this file proves about counters is that the adapter returns the presented
 * value faithfully — which is the input that rule reads.
 */

/** `SEC-216`: the RP id is the ADMIN HOST. The apex below is what it must never be. */
const ADMIN_HOST = 'admin.example.test';
const APEX_HOST = 'example.test';
const ADMIN_ORIGIN = 'https://admin.example.test';

const rp: WebAuthnRelyingParty = {
  rpId: ADMIN_HOST,
  rpOrigin: ADMIN_ORIGIN,
  rpName: 'Loom & Ochre Studio Console',
};

const port = createSimpleWebAuthnPort();

async function enrol(authenticator = createVirtualAuthenticator()) {
  const options = await port.createRegistrationOptions({
    rp,
    adminUserId: '00000000-0000-4000-8000-000000000001',
    displayName: 'Aarti',
    excludeCredentials: [],
  });

  const verification = await port.verifyRegistration({
    rp,
    expectedChallenge: options.challenge,
    response: authenticator.register({
      challenge: options.challenge,
      origin: ADMIN_ORIGIN,
      rpId: ADMIN_HOST,
    }),
  });

  return { authenticator, options, verification };
}

describe('the registration options (SEC-215, SEC-216, §2.1)', () => {
  it('given the admin relying party, when options are minted, then rpId is the ADMIN HOST and never the apex', async () => {
    const options = await port.createRegistrationOptions({
      rp,
      adminUserId: '00000000-0000-4000-8000-000000000001',
      displayName: 'Aarti',
      excludeCredentials: [],
    });

    // A passkey scoped to the apex could be asserted from a compromised `www.` — so it is not.
    expect(options.optionsJson.rp).toMatchObject({ id: ADMIN_HOST, name: rp.rpName });
    expect(JSON.stringify(options.optionsJson)).not.toContain(`"${APEX_HOST}"`);
  });

  it('given any registration, when options are minted, then user verification is REQUIRED and attestation is none', async () => {
    const options = await port.createRegistrationOptions({
      rp,
      adminUserId: '00000000-0000-4000-8000-000000000001',
      displayName: 'Aarti',
      excludeCredentials: [],
    });

    expect(options.optionsJson.authenticatorSelection).toMatchObject({
      userVerification: 'required',
      residentKey: 'required',
    });
    expect(options.optionsJson.attestation).toBe('none');
    expect(options.optionsJson.timeout).toBe(60_000);
  });

  it('given an already-enrolled passkey, when options are minted, then it is excluded so the device refuses itself', async () => {
    const options = await port.createRegistrationOptions({
      rp,
      adminUserId: '00000000-0000-4000-8000-000000000001',
      displayName: 'Aarti',
      excludeCredentials: [
        { credentialId: 'already-here', publicKey: 'x', signCount: 0, transports: ['internal'] },
      ],
    });

    expect(options.optionsJson.excludeCredentials).toStrictEqual([
      { id: 'already-here', transports: ['internal'], type: 'public-key' },
    ]);
  });

  it('given two ceremonies, when options are minted, then the challenges differ', async () => {
    const first = await port.createRegistrationOptions({
      rp,
      adminUserId: '00000000-0000-4000-8000-000000000001',
      displayName: 'Aarti',
      excludeCredentials: [],
    });
    const second = await port.createAssertionOptions({ rp, allowCredentials: [] });

    expect(first.challenge).not.toBe(second.challenge);
    expect(first.challenge.length).toBeGreaterThan(20);
  });
});

describe('verifying a registration (§2.1)', () => {
  it('given a real ceremony on the admin origin, when it is verified, then the credential is returned with signCount and a null AAGUID', async () => {
    const { verification } = await enrol();

    expect(verification.verified).toBe(true);
    if (!verification.verified) return;
    expect(verification.signCount).toBe(0);
    // The all-zero AAGUID is recorded as `null`: two authenticators that both declined to say
    // what they are must not read as "both passkeys live on the same phone".
    expect(verification.aaguid).toBeNull();
    expect(verification.transports).toStrictEqual(['internal']);
    expect(verification.publicKey.length).toBeGreaterThan(0);
  });

  it('given an authenticator that names itself, when it is verified, then its AAGUID is kept for the same-device warning', async () => {
    const named = createVirtualAuthenticator({
      aaguid: Uint8Array.from({ length: 16 }, (_v, i) => i + 1),
    });
    const { verification } = await enrol(named);

    expect(verification.verified).toBe(true);
    if (!verification.verified) return;
    expect(verification.aaguid).toBe('01020304-0506-0708-090a-0b0c0d0e0f10');
  });

  it('given a ceremony bound to the APEX domain, when it is verified against the admin RP id, then it is REFUSED (SEC-216)', async () => {
    const authenticator = createVirtualAuthenticator();
    const options = await port.createRegistrationOptions({
      rp,
      adminUserId: '00000000-0000-4000-8000-000000000001',
      displayName: 'Aarti',
      excludeCredentials: [],
    });

    const verification = await port.verifyRegistration({
      rp,
      expectedChallenge: options.challenge,
      // The authenticator computed its rpIdHash over `example.test`, which is exactly what a
      // passkey enrolled at the apex would do.
      response: authenticator.register({
        challenge: options.challenge,
        origin: ADMIN_ORIGIN,
        rpId: APEX_HOST,
      }),
    });

    expect(verification.verified).toBe(false);
  });

  it('given a ceremony from a hostile origin, when it is verified, then it is REFUSED', async () => {
    const authenticator = createVirtualAuthenticator();
    const options = await port.createRegistrationOptions({
      rp,
      adminUserId: '00000000-0000-4000-8000-000000000001',
      displayName: 'Aarti',
      excludeCredentials: [],
    });

    const verification = await port.verifyRegistration({
      rp,
      expectedChallenge: options.challenge,
      response: authenticator.register({
        challenge: options.challenge,
        origin: 'https://admin-example.evil.test',
        rpId: ADMIN_HOST,
      }),
    });

    expect(verification.verified).toBe(false);
  });

  it('given an authenticator that did NOT verify the user, when it is verified, then it is REFUSED (SEC-215)', async () => {
    const authenticator = createVirtualAuthenticator();
    const options = await port.createRegistrationOptions({
      rp,
      adminUserId: '00000000-0000-4000-8000-000000000001',
      displayName: 'Aarti',
      excludeCredentials: [],
    });

    const verification = await port.verifyRegistration({
      rp,
      expectedChallenge: options.challenge,
      response: authenticator.register({
        challenge: options.challenge,
        origin: ADMIN_ORIGIN,
        rpId: ADMIN_HOST,
        userVerified: false,
      }),
    });

    expect(verification.verified).toBe(false);
  });

  it('given a DIFFERENT challenge from the one we minted, when it is verified, then it is REFUSED (no replay)', async () => {
    const authenticator = createVirtualAuthenticator();
    const options = await port.createRegistrationOptions({
      rp,
      adminUserId: '00000000-0000-4000-8000-000000000001',
      displayName: 'Aarti',
      excludeCredentials: [],
    });
    const other = await port.createRegistrationOptions({
      rp,
      adminUserId: '00000000-0000-4000-8000-000000000001',
      displayName: 'Aarti',
      excludeCredentials: [],
    });

    const verification = await port.verifyRegistration({
      rp,
      expectedChallenge: other.challenge,
      response: authenticator.register({
        challenge: options.challenge,
        origin: ADMIN_ORIGIN,
        rpId: ADMIN_HOST,
      }),
    });

    expect(verification.verified).toBe(false);
  });

  it('given a response that is not a WebAuthn response at all, when it is verified, then it ANSWERS rather than throws', async () => {
    const verification = await port.verifyRegistration({
      rp,
      expectedChallenge: 'anything',
      response: { id: 'nonsense', response: { clientDataJSON: '!!!' } },
    });

    expect(verification).toStrictEqual({ verified: false, reason: 'MALFORMED_RESPONSE' });
  });
});

describe('verifying an assertion (§2.1)', () => {
  async function enrolled() {
    const { authenticator, verification } = await enrol();
    if (!verification.verified) throw new Error('fixture registration failed');
    return {
      authenticator,
      stored: {
        credentialId: verification.credentialId,
        publicKey: verification.publicKey,
        signCount: verification.signCount,
        transports: verification.transports,
      },
    };
  }

  it('given a real assertion on the admin origin, when it is verified, then the PRESENTED counter comes back untouched', async () => {
    const { authenticator, stored } = await enrolled();
    const options = await port.createAssertionOptions({ rp, allowCredentials: [stored] });

    const verification = await port.verifyAssertion({
      rp,
      expectedChallenge: options.challenge,
      credential: stored,
      response: authenticator.assert({
        challenge: options.challenge,
        origin: ADMIN_ORIGIN,
        rpId: ADMIN_HOST,
        signCount: 7,
      }),
    });

    expect(verification).toStrictEqual({ verified: true, newSignCount: 7 });
  });

  it('given a COUNTER THAT WENT BACKWARDS, when it is verified, then the adapter still ANSWERS — the rule is the callers (§2.1)', async () => {
    // The library would THROW here if it were doing the counter check itself. The adapter passes
    // `counter: 0` deliberately so that "cloned authenticator" is a value the action can branch
    // on — revoke the session, write an AlertEvent — rather than an exception indistinguishable
    // from a bad signature. `isSignCountRegression(7, 5)` is what refuses it.
    const { authenticator, stored } = await enrolled();
    const options = await port.createAssertionOptions({ rp, allowCredentials: [stored] });

    const verification = await port.verifyAssertion({
      rp,
      expectedChallenge: options.challenge,
      credential: { ...stored, signCount: 7 },
      response: authenticator.assert({
        challenge: options.challenge,
        origin: ADMIN_ORIGIN,
        rpId: ADMIN_HOST,
        signCount: 5,
      }),
    });

    expect(verification).toStrictEqual({ verified: true, newSignCount: 5 });
  });

  it('given an assertion signed for the APEX rp id, when it is verified, then it is REFUSED (SEC-216)', async () => {
    const { authenticator, stored } = await enrolled();
    const options = await port.createAssertionOptions({ rp, allowCredentials: [stored] });

    const verification = await port.verifyAssertion({
      rp,
      expectedChallenge: options.challenge,
      credential: stored,
      response: authenticator.assert({
        challenge: options.challenge,
        origin: ADMIN_ORIGIN,
        rpId: APEX_HOST,
        signCount: 1,
      }),
    });

    expect(verification.verified).toBe(false);
  });

  it('given an assertion from a hostile origin, when it is verified, then it is REFUSED', async () => {
    const { authenticator, stored } = await enrolled();
    const options = await port.createAssertionOptions({ rp, allowCredentials: [stored] });

    const verification = await port.verifyAssertion({
      rp,
      expectedChallenge: options.challenge,
      credential: stored,
      response: authenticator.assert({
        challenge: options.challenge,
        origin: 'https://admin-example.evil.test',
        rpId: ADMIN_HOST,
        signCount: 1,
      }),
    });

    expect(verification.verified).toBe(false);
  });

  it('given an assertion with no user verification, when it is verified, then it is REFUSED (SEC-215)', async () => {
    const { authenticator, stored } = await enrolled();
    const options = await port.createAssertionOptions({ rp, allowCredentials: [stored] });

    const verification = await port.verifyAssertion({
      rp,
      expectedChallenge: options.challenge,
      credential: stored,
      response: authenticator.assert({
        challenge: options.challenge,
        origin: ADMIN_ORIGIN,
        rpId: ADMIN_HOST,
        signCount: 1,
        userVerified: false,
      }),
    });

    expect(verification.verified).toBe(false);
  });

  it('given a SECOND authenticator’s signature against the first one’s stored key, when it is verified, then it is REFUSED', async () => {
    const { stored } = await enrolled();
    const impostor = createVirtualAuthenticator();
    const options = await port.createAssertionOptions({ rp, allowCredentials: [stored] });

    const verification = await port.verifyAssertion({
      rp,
      expectedChallenge: options.challenge,
      credential: stored,
      response: {
        ...impostor.assert({
          challenge: options.challenge,
          origin: ADMIN_ORIGIN,
          rpId: ADMIN_HOST,
          signCount: 1,
        }),
        // It even claims to be the enrolled credential. The signature is what refuses it.
        id: stored.credentialId,
        rawId: stored.credentialId,
      },
    });

    expect(verification.verified).toBe(false);
  });

  it('given the assertion options, when they are minted, then user verification is REQUIRED', async () => {
    const options = await port.createAssertionOptions({ rp, allowCredentials: [] });

    expect(options.optionsJson.userVerification).toBe('required');
    expect(options.optionsJson.rpId).toBe(ADMIN_HOST);
    expect(options.optionsJson.timeout).toBe(60_000);
  });

  it('given garbage, when an assertion is verified, then it ANSWERS rather than throws', async () => {
    const verification = await port.verifyAssertion({
      rp,
      expectedChallenge: 'anything',
      credential: { credentialId: 'x', publicKey: 'y', signCount: 0 },
      response: { id: 'x', response: {} },
    });

    expect(verification).toStrictEqual({ verified: false, reason: 'MALFORMED_RESPONSE' });
  });
});
