import { createSimpleWebAuthnPort } from '@repo/adapter-webauthn/simplewebauthn';
import type { WebAuthnRelyingParty } from '@repo/core/authz';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  AdminAuthError,
  checkPasskeyAssertionLimit,
  createAdminAuthActions,
  ASSERT_PASSKEY_SPEC,
  BEGIN_ASSERTION_SPEC,
  BEGIN_PASSKEY_REGISTRATION_SPEC,
  REGISTER_PASSKEY_SPEC,
  STEP_UP_SPEC,
} from '../../apps/console/src/actions/admin-auth';
import {
  AdminActionDeniedError,
  createAdminGuard,
  type AdminActionRequest,
} from '../../apps/console/src/actions/_guard';
import { adminActionRegistry } from '../../apps/console/src/actions/_registry';
import { env } from '../../apps/console/src/env';
import { createAdminAuthAuditWriter } from '../../apps/console/src/server/audit';
import { createVirtualAuthenticator } from '../adapters/webauthn/virtual-authenticator';
import {
  closeConsolePools,
  cookieHeader,
  deleteAdminFixtures,
  insertAdminCredentials,
  insertAdminSession,
  insertAdminUser,
  readAlertRows,
  readAuditRows,
  readSessionRows,
} from '../console/helpers/admin-session-fixtures';

/**
 * Phase 31c §6 — the five ceremonies against a REAL Postgres, a REAL WebAuthn verifier and a
 * REAL P-256 authenticator, with the client stubbed hostile.
 *
 * Nothing about a passkey is mocked here. The registration is verified, the assertion is signed,
 * the counter is compared, the token is rotated and the ledger row is read back out of Postgres.
 * The only injected seams are the ones a spec cannot otherwise reach: the clock (so 120 s and
 * 15:01 do not need a sleep) and the rate limiter (so "the sixth attempt" is a test case rather
 * than five real ones).
 */

const RP_ID = 'admin.example.test';
const RP_ORIGIN = 'https://admin.example.test';
const RELYING_PARTY: WebAuthnRelyingParty = {
  rpId: RP_ID,
  rpOrigin: RP_ORIGIN,
  rpName: 'Fixture Studio Console',
};

const GOOGLE_ONLY = { google: true, passkey: false, stepUpAt: {} };
const FULL_FACTORS = { google: true, passkey: true, stepUpAt: {} };

let adminUserId: string;
let clock: Date;

function guard() {
  return createAdminGuard({
    now: () => clock,
    denialFloorMs: 0,
    stepUpTtlMinutes: 15,
    recordFailedAdminLoginBurst: async () => Promise.resolve(1),
    shouldWriteSessionDriftAlert: async () => Promise.resolve(false),
  });
}

function actions(overrides: Parameters<typeof createAdminAuthActions>[0] = {}) {
  return createAdminAuthActions({
    assertAdminAction: guard(),
    webauthn: createSimpleWebAuthnPort(),
    relyingParty: RELYING_PARTY,
    checkAssertionLimit: async () => Promise.resolve('ALLOW'),
    now: () => clock,
    ...overrides,
  });
}

/** The four fields the gate reads. There is no parameter here that could carry `isAdmin`. */
function requestFor(rawToken: string | null): AdminActionRequest {
  return {
    origin: env.ADMIN_ORIGIN,
    cookieHeader: rawToken === null ? null : cookieHeader(rawToken),
    ip: '203.0.113.10',
    userAgent: 'Fixture/1.0',
  };
}

type Options = { challenge: string } & Record<string, unknown>;

/** Runs a whole enrolment: begin → the authenticator answers → finish. Returns the new cookie. */
async function enrolPasskey(input: {
  readonly rawToken: string;
  readonly authenticator?: ReturnType<typeof createVirtualAuthenticator>;
  readonly deviceLabel?: string;
  readonly allowDuplicateAuthenticator?: boolean;
  readonly act?: ReturnType<typeof actions>;
}): Promise<{ rawToken: string; authenticator: ReturnType<typeof createVirtualAuthenticator> }> {
  const act = input.act ?? actions();
  const authenticator = input.authenticator ?? createVirtualAuthenticator();

  const options = (await act.beginPasskeyRegistration(requestFor(input.rawToken))) as Options;
  const result = await act.registerPasskey(
    {
      response: authenticator.register({
        challenge: options.challenge,
        origin: RP_ORIGIN,
        rpId: RP_ID,
      }),
      deviceLabel: input.deviceLabel ?? 'My phone',
      allowDuplicateAuthenticator: input.allowDuplicateAuthenticator ?? false,
    },
    requestFor(input.rawToken),
  );

  return { rawToken: result.rawToken, authenticator };
}

/** Runs a whole assertion for `admin.assertPasskey`. */
async function assertPasskey(input: {
  readonly rawToken: string;
  readonly authenticator: ReturnType<typeof createVirtualAuthenticator>;
  readonly signCount: number;
  readonly act?: ReturnType<typeof actions>;
}): Promise<{ rawToken: string }> {
  const act = input.act ?? actions();
  const options = (await act.beginAssertion(requestFor(input.rawToken))) as Options;
  return act.assertPasskey(
    {
      response: input.authenticator.assert({
        challenge: options.challenge,
        origin: RP_ORIGIN,
        rpId: RP_ID,
        signCount: input.signCount,
      }),
    },
    requestFor(input.rawToken),
  );
}

async function sessionRow(sessionId: string) {
  const rows = await readSessionRows(adminUserId);
  const row = rows.find((candidate) => candidate.id === sessionId);
  if (row === undefined) throw new Error('session row vanished');
  return row;
}

afterAll(async () => {
  await closeConsolePools();
});

beforeEach(async () => {
  clock = new Date();
  adminUserId = await insertAdminUser({ isActive: true });
});

afterEach(async () => {
  await deleteAdminFixtures(adminUserId);
});

describe('admin.registerPasskey (§2.2, AC 3)', () => {
  it('given a bootstrap session, when a passkey is enrolled, then the factor rises, the token rotates and Session.id does not', async () => {
    const caller = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    const before = await sessionRow(caller.sessionId);

    const enrolled = await enrolPasskey({ rawToken: caller.rawToken });

    const after = await sessionRow(caller.sessionId);
    // SEC-230: one row, one id, a NEW bearer token.
    expect(after.id).toBe(before.id);
    expect(after.tokenHash).not.toBe(before.tokenHash);
    expect(after.factorsJson.passkey).toBe(true);
    // A sign-in-shaped ceremony writes NO step-up (SEC-231) — not even the one that enrols.
    expect(after.factorsJson.stepUpAt).toStrictEqual({});
    expect(enrolled.rawToken).not.toBe(caller.rawToken);

    // The OLD cookie is dead the moment privilege changed. No session fixation.
    await expect(
      actions().beginPasskeyRegistration(requestFor(caller.rawToken)),
    ).rejects.toBeInstanceOf(AdminActionDeniedError);
  });

  it('given the enrolment, when the row is read, then the label, the AAGUID and the counter are stored', async () => {
    const caller = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    const named = createVirtualAuthenticator({
      aaguid: Uint8Array.from({ length: 16 }, (_v, index) => index + 1),
    });

    await enrolPasskey({
      rawToken: caller.rawToken,
      authenticator: named,
      deviceLabel: 'The key in the kitchen drawer',
    });

    const credentials = await readCredentials();
    expect(credentials).toHaveLength(1);
    expect(credentials[0]).toMatchObject({
      deviceLabel: 'The key in the kitchen drawer',
      aaguid: '01020304-0506-0708-090a-0b0c0d0e0f10',
      revokedAt: null,
    });
    expect(Number(credentials[0]?.signCount)).toBe(0);
  });

  it('given passkey #1 enrolled, when the SAME session asks for recovery codes, then it is NOT deadlocked', async () => {
    // Without `factors.passkey = true` on registration, a bootstrap session could enrol passkey
    // #1 and then be refused `admin.generateRecoveryCodes` for having no passkey factor, forever.
    const caller = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    const first = await enrolPasskey({ rawToken: caller.rawToken });
    const second = await enrolPasskey({
      rawToken: first.rawToken,
      authenticator: createVirtualAuthenticator({
        aaguid: Uint8Array.from({ length: 16 }, () => 9),
      }),
      deviceLabel: 'A second device',
    });

    const row = await sessionRow(caller.sessionId);
    expect(row.factorsJson.passkey).toBe(true);
    expect(second.rawToken).not.toBe(first.rawToken);
    expect(await readCredentials()).toHaveLength(2);
  });

  it('given a SECOND passkey with the same AAGUID, when it is enrolled without confirmation, then it is refused', async () => {
    const caller = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    const first = await enrolPasskey({
      rawToken: caller.rawToken,
      authenticator: createVirtualAuthenticator({
        aaguid: Uint8Array.from({ length: 16 }, () => 7),
      }),
    });

    const sameDevice = createVirtualAuthenticator({
      aaguid: Uint8Array.from({ length: 16 }, () => 7),
    });

    await expect(
      enrolPasskey({ rawToken: first.rawToken, authenticator: sameDevice }),
    ).rejects.toMatchObject({ code: 'DUPLICATE_AUTHENTICATOR' });
    expect(await readCredentials()).toHaveLength(1);

    // `Add it anyway` runs a WHOLE fresh ceremony — the refused challenge was burned.
    await enrolPasskey({
      rawToken: first.rawToken,
      authenticator: sameDevice,
      allowDuplicateAuthenticator: true,
    });
    expect(await readCredentials()).toHaveLength(2);
  });

  it('given an expired challenge, when the ceremony finishes, then it is refused and the challenge is gone', async () => {
    const caller = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    const act = actions();
    const authenticator = createVirtualAuthenticator();
    const options = (await act.beginPasskeyRegistration(requestFor(caller.rawToken))) as Options;

    clock = new Date(clock.getTime() + 120_001);

    await expect(
      act.registerPasskey(
        {
          response: authenticator.register({
            challenge: options.challenge,
            origin: RP_ORIGIN,
            rpId: RP_ID,
          }),
          deviceLabel: null,
          allowDuplicateAuthenticator: false,
        },
        requestFor(caller.rawToken),
      ),
    ).rejects.toMatchObject({ code: 'PASSKEY_CEREMONY_EXPIRED' });

    const row = await sessionRow(caller.sessionId);
    expect(row.factorsJson).toStrictEqual({ google: true, passkey: false, stepUpAt: {} });
    expect(await readCredentials()).toHaveLength(0);
  });

  it('given a challenge that was already used, when it is replayed, then it is refused (AC 5)', async () => {
    const caller = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    const act = actions();
    const authenticator = createVirtualAuthenticator();
    const options = (await act.beginPasskeyRegistration(requestFor(caller.rawToken))) as Options;

    const response = authenticator.register({
      challenge: options.challenge,
      origin: RP_ORIGIN,
      rpId: RP_ID,
    });
    const first = await act.registerPasskey(
      { response, deviceLabel: null, allowDuplicateAuthenticator: false },
      requestFor(caller.rawToken),
    );

    await expect(
      act.registerPasskey(
        { response, deviceLabel: null, allowDuplicateAuthenticator: true },
        requestFor(first.rawToken),
      ),
    ).rejects.toMatchObject({ code: 'PASSKEY_CEREMONY_EXPIRED' });
  });

  it('given a forged payload, when it is sent, then nothing in it is read (AC-S5)', async () => {
    const caller = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    const act = actions();
    const authenticator = createVirtualAuthenticator();
    const options = (await act.beginPasskeyRegistration(requestFor(caller.rawToken))) as Options;

    await act.registerPasskey(
      {
        response: {
          ...authenticator.register({
            challenge: options.challenge,
            origin: RP_ORIGIN,
            rpId: RP_ID,
          }),
          // Every one of these is inert: the action reads `response.id` as a lookup key and hands
          // the rest to the verifier, and the verifier reads only what WebAuthn defines.
          isAdmin: true,
          role: 'OWNER',
          stepUp: true,
          confirmed: true,
        },
        deviceLabel: null,
        allowDuplicateAuthenticator: false,
      },
      requestFor(caller.rawToken),
    );

    const row = await sessionRow(caller.sessionId);
    expect(row.factorsJson.stepUpAt).toStrictEqual({});
  });
});

describe('admin.assertPasskey (§2.2, AC 3, AC 4)', () => {
  it('given a signed-out-of-passkey session, when it asserts, then the factor rises, the token rotates and NO step-up is written', async () => {
    const bootstrap = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    const { rawToken, authenticator } = await enrolPasskey({ rawToken: bootstrap.rawToken });

    // A fresh sign-in: a NEW session row with Google only, and the passkey already enrolled.
    const signIn = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    const before = await sessionRow(signIn.sessionId);

    const asserted = await assertPasskey({
      rawToken: signIn.rawToken,
      authenticator,
      signCount: 1,
    });

    const after = await sessionRow(signIn.sessionId);
    expect(after.id).toBe(before.id);
    expect(after.tokenHash).not.toBe(before.tokenHash);
    expect(after.factorsJson.passkey).toBe(true);
    // SEC-231. PRD §5.2.1's flow diagram says `stepUpAt = now` here; it is wrong and this is why.
    expect(after.factorsJson.stepUpAt).toStrictEqual({});
    expect(asserted.rawToken).not.toBe(signIn.rawToken);
    expect(rawToken).not.toBe(asserted.rawToken);

    const credentials = await readCredentials();
    // `AdminCredential.signCount` is `bigint` (WebAuthn's counter is unsigned 32-bit and does
    // not fit `int4`), and the driver hands a bigint back as a string.
    expect(Number(credentials[0]?.signCount)).toBe(1);
    expect(credentials[0]?.lastUsedAt).not.toBeNull();
  });

  it('given a fully-enrolled owner, when she has just asserted, then EVERY guarded fixture action is still denied (SEC-231)', async () => {
    const { assertedToken } = await fullyEnrolledAndAsserted();

    for (const actionClass of ['PRICE', 'REFUND', 'DELETION'] as const) {
      await expect(
        guard()(
          { name: 'fixture.guarded', mutating: true, guarded: actionClass },
          requestFor(assertedToken),
        ),
      ).rejects.toMatchObject({ code: 'STEP_UP_REQUIRED' });
    }
  });

  it('given a counter that did not move, when it asserts, then it is REFUSED, the session is REVOKED and one alert exists (AC 6)', async () => {
    const { authenticator } = await fullyEnrolledAndAsserted();

    // Each assertion is a FRESH sign-in, exactly as it is in life: a session that already
    // carries the passkey factor has no reason to assert again, and the gate says so.
    const first = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    // The stored counter is already 11 from the fixture sign-in. Counting up is fine…
    await assertPasskey({ rawToken: first.rawToken, authenticator, signCount: 20 });

    // …and presenting the SAME value again is not: `0 → 0` is the only standing still we allow.
    const second = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    await expect(
      assertPasskey({ rawToken: second.rawToken, authenticator, signCount: 20 }),
    ).rejects.toMatchObject({ code: 'CLONED_AUTHENTICATOR' });

    const row = await sessionRow(second.sessionId);
    expect(row.revokedAt).not.toBeNull();

    const alerts = await readAlertRows(adminUserId);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      type: 'FAILED_ADMIN_LOGIN_BURST',
      channel: 'PHONE_CALL',
      sentAt: null,
    });
    expect(alerts[0]?.payloadJson.reason).toBe('SIGN_COUNT_REGRESSION');

    const rejected = (await readAuditRows(adminUserId)).filter(
      (audit) => audit.action === 'admin.credentialRejected',
    );
    expect(rejected).toHaveLength(1);
  });

  it('given an authenticator that never counts, when it asserts twice at zero, then both are ACCEPTED (AC 6)', async () => {
    const { authenticator } = await fullyEnrolledAndAsserted({ signCount: 0 });

    const first = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    const firstResult = await assertPasskey({
      rawToken: first.rawToken,
      authenticator,
      signCount: 0,
    });

    const second = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    const secondResult = await assertPasskey({
      rawToken: second.rawToken,
      authenticator,
      signCount: 0,
    });

    expect(secondResult.rawToken).not.toBe(firstResult.rawToken);
    expect(await readAlertRows(adminUserId)).toHaveLength(0);
  });

  it('given a passkey belonging to ANOTHER admin, when it is presented, then it is refused', async () => {
    const otherAdminId = await insertAdminUser({ isActive: true });
    try {
      const otherBootstrap = await insertAdminSession({
        adminUserId: otherAdminId,
        factorsJson: GOOGLE_ONLY,
      });
      // Enrol under the OTHER admin, then present it on OUR session.
      const previousAdmin = adminUserId;
      adminUserId = otherAdminId;
      const stranger = await enrolPasskey({ rawToken: otherBootstrap.rawToken });
      adminUserId = previousAdmin;

      const bootstrap = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
      await enrolPasskey({ rawToken: bootstrap.rawToken });
      const mine = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });

      await expect(
        assertPasskey({
          rawToken: mine.rawToken,
          authenticator: stranger.authenticator,
          signCount: 1,
        }),
      ).rejects.toMatchObject({ code: 'PASSKEY_VERIFICATION_FAILED' });
    } finally {
      await deleteAdminFixtures(otherAdminId);
    }
  });

  it('given the rate limiter says no, when the assertion begins, then it is refused with the window end (SEC-ADM-04)', async () => {
    const bootstrap = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    await enrolPasskey({ rawToken: bootstrap.rawToken });
    const signIn = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });

    const limited = actions({ checkAssertionLimit: async () => Promise.resolve('DENY') });
    const error: unknown = await limited.beginAssertion(requestFor(signIn.rawToken)).then(
      () => null,
      (thrown: unknown) => thrown,
    );

    expect(error).toBeInstanceOf(AdminAuthError);
    expect((error as AdminAuthError).code).toBe('ASSERTION_RATE_LIMITED');
    expect((error as AdminAuthError).retryAt).toBeInstanceOf(Date);
    // The window is fixed and five minutes wide, so the copy states a time that is really true.
    expect((error as AdminAuthError).retryAt?.getTime()).toBeGreaterThan(clock.getTime());
    expect((error as AdminAuthError).retryAt?.getTime()).toBeLessThanOrEqual(
      clock.getTime() + 5 * 60_000,
    );
  });

  it('given an account with no passkey at all, when the assertion begins, then it says so and mints no challenge', async () => {
    const caller = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });

    await expect(actions().beginAssertion(requestFor(caller.rawToken))).rejects.toMatchObject({
      code: 'NO_PASSKEY_REGISTERED',
    });

    const row = await sessionRow(caller.sessionId);
    expect(row.factorsJson).toStrictEqual({ google: true, passkey: false, stepUpAt: {} });
  });
});

describe('admin.stepUp (§2.2, AC 3, AC 4)', () => {
  it('given a fresh assertion for PRICE, when it is written, then exactly one class is recorded and REFUND is still denied', async () => {
    const { assertedToken, authenticator, sessionId } = await fullyEnrolledAndAsserted();
    const act = actions();

    const before = await sessionRow(sessionId);
    const options = (await act.beginAssertion(requestFor(assertedToken))) as Options;
    const stepped = await act.stepUp(
      {
        actionClass: 'PRICE',
        response: authenticator.assert({
          challenge: options.challenge,
          origin: RP_ORIGIN,
          rpId: RP_ID,
          signCount: 20,
        }),
      },
      requestFor(assertedToken),
    );

    const after = await sessionRow(sessionId);
    expect(after.id).toBe(before.id);
    expect(after.tokenHash).not.toBe(before.tokenHash);
    expect(after.factorsJson.stepUpAt).toStrictEqual({ PRICE: clock.toISOString() });

    await expect(
      guard()(
        { name: 'fixture.price', mutating: true, guarded: 'PRICE' },
        requestFor(stepped.rawToken),
      ),
    ).resolves.toMatchObject({ adminUserId });
    await expect(
      guard()(
        { name: 'fixture.refund', mutating: true, guarded: 'REFUND' },
        requestFor(stepped.rawToken),
      ),
    ).rejects.toMatchObject({ code: 'STEP_UP_REQUIRED' });
  });

  it('given a PRICE step-up, when 15:01 has passed, then the PRICE action is denied again', async () => {
    const { assertedToken, authenticator } = await fullyEnrolledAndAsserted();
    const act = actions();
    const options = (await act.beginAssertion(requestFor(assertedToken))) as Options;
    const stepped = await act.stepUp(
      {
        actionClass: 'PRICE',
        response: authenticator.assert({
          challenge: options.challenge,
          origin: RP_ORIGIN,
          rpId: RP_ID,
          signCount: 30,
        }),
      },
      requestFor(assertedToken),
    );

    clock = new Date(clock.getTime() + 15 * 60_000 + 1_000);
    await expect(
      guard()(
        { name: 'fixture.price', mutating: true, guarded: 'PRICE' },
        requestFor(stepped.rawToken),
      ),
    ).rejects.toMatchObject({ code: 'STEP_UP_REQUIRED' });
  });
});

describe('the ceremonies refuse everything they should (§2.1, §2.2)', () => {
  it('given a TAMPERED registration response, when it is verified, then it is refused and nothing is written', async () => {
    const caller = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    const act = actions();
    const authenticator = createVirtualAuthenticator();
    const options = (await act.beginPasskeyRegistration(requestFor(caller.rawToken))) as Options;
    const honest = authenticator.register({
      challenge: options.challenge,
      origin: RP_ORIGIN,
      rpId: RP_ID,
    });

    await expect(
      act.registerPasskey(
        {
          // The attestation is real; the client data is a lie about which origin it came from.
          response: {
            ...honest,
            response: {
              ...(honest.response as Record<string, unknown>),
              clientDataJSON: Buffer.from(
                JSON.stringify({
                  type: 'webauthn.create',
                  challenge: options.challenge,
                  origin: 'https://evil.example',
                }),
              ).toString('base64url'),
            },
          },
          deviceLabel: null,
          allowDuplicateAuthenticator: false,
        },
        requestFor(caller.rawToken),
      ),
    ).rejects.toMatchObject({ code: 'PASSKEY_VERIFICATION_FAILED' });

    expect(await readCredentials()).toHaveLength(0);
    // The challenge is burned even on the failing path — an attacker does not get to keep
    // guessing against it.
    const row = await sessionRow(caller.sessionId);
    expect(row.factorsJson).toStrictEqual({ google: true, passkey: false, stepUpAt: {} });
  });

  it('given a TAMPERED assertion, when it is verified, then it is refused and the counter does not move', async () => {
    const { authenticator } = await fullyEnrolledAndAsserted();
    const signIn = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    const act = actions();
    const options = (await act.beginAssertion(requestFor(signIn.rawToken))) as Options;
    const honest = authenticator.assert({
      challenge: options.challenge,
      origin: RP_ORIGIN,
      rpId: RP_ID,
      signCount: 50,
    });

    await expect(
      act.assertPasskey(
        {
          response: {
            ...honest,
            response: {
              ...(honest.response as Record<string, unknown>),
              // A real signature, over different bytes.
              signature: Buffer.from('nonsense').toString('base64url'),
            },
          },
        },
        requestFor(signIn.rawToken),
      ),
    ).rejects.toMatchObject({ code: 'PASSKEY_VERIFICATION_FAILED' });

    const credentials = await readCredentials();
    expect(Number(credentials[0]?.signCount)).toBe(11);
  });

  it.each([
    ['an unknown credential id', 'never-enrolled'],
    ['no id at all', ''],
  ])('given %s, when an assertion is presented, then it is refused', async (_label, id) => {
    const { authenticator } = await fullyEnrolledAndAsserted();
    const signIn = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    const act = actions();
    const options = (await act.beginAssertion(requestFor(signIn.rawToken))) as Options;

    await expect(
      act.assertPasskey(
        {
          response: {
            ...authenticator.assert({
              challenge: options.challenge,
              origin: RP_ORIGIN,
              rpId: RP_ID,
              signCount: 50,
            }),
            id,
          },
        },
        requestFor(signIn.rawToken),
      ),
    ).rejects.toMatchObject({ code: 'PASSKEY_VERIFICATION_FAILED' });
  });

  it('given a REVOKED passkey, when it asserts, then it is refused — a revoked credential is not a credential', async () => {
    const { authenticator } = await fullyEnrolledAndAsserted();
    const { consoleDatabase } = await import('../../apps/console/src/server/database');
    const { sql } = await import('drizzle-orm');
    const credentials = await readCredentials();
    await consoleDatabase.db.execute(
      sql`UPDATE "AdminCredential" SET "revokedAt" = now()
          WHERE "adminUserId" = ${adminUserId} AND "credentialId" = ${authenticator.credentialId}`,
    );
    expect(credentials.length).toBeGreaterThan(0);

    const signIn = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    const act = actions();
    const options = (await act.beginAssertion(requestFor(signIn.rawToken))) as Options;

    await expect(
      act.assertPasskey(
        {
          response: authenticator.assert({
            challenge: options.challenge,
            origin: RP_ORIGIN,
            rpId: RP_ID,
            signCount: 50,
          }),
        },
        requestFor(signIn.rawToken),
      ),
    ).rejects.toMatchObject({ code: 'PASSKEY_VERIFICATION_FAILED' });
  });

  it('given no challenge was ever minted, when an assertion arrives, then it is refused', async () => {
    const { authenticator } = await fullyEnrolledAndAsserted();
    const signIn = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });

    await expect(
      actions().assertPasskey(
        {
          response: authenticator.assert({
            challenge: 'a-challenge-we-never-minted',
            origin: RP_ORIGIN,
            rpId: RP_ID,
            signCount: 50,
          }),
        },
        requestFor(signIn.rawToken),
      ),
    ).rejects.toMatchObject({ code: 'PASSKEY_CEREMONY_EXPIRED' });
  });

  it('given an expired challenge, when admin.stepUp runs, then it is refused and no class is written', async () => {
    const { assertedToken, authenticator, sessionId } = await fullyEnrolledAndAsserted();
    const act = actions();
    const options = (await act.beginAssertion(requestFor(assertedToken))) as Options;

    clock = new Date(clock.getTime() + 120_001);
    await expect(
      act.stepUp(
        {
          actionClass: 'REFUND',
          response: authenticator.assert({
            challenge: options.challenge,
            origin: RP_ORIGIN,
            rpId: RP_ID,
            signCount: 60,
          }),
        },
        requestFor(assertedToken),
      ),
    ).rejects.toMatchObject({ code: 'PASSKEY_CEREMONY_EXPIRED' });

    expect((await sessionRow(sessionId)).factorsJson.stepUpAt).toStrictEqual({});
  });

  it('given no device label, when a passkey is enrolled, then the column is honestly null', async () => {
    const caller = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    const act = actions();
    const authenticator = createVirtualAuthenticator();
    const options = (await act.beginPasskeyRegistration(requestFor(caller.rawToken))) as Options;

    await act.registerPasskey(
      {
        response: authenticator.register({
          challenge: options.challenge,
          origin: RP_ORIGIN,
          rpId: RP_ID,
        }),
        deviceLabel: null,
        allowDuplicateAuthenticator: false,
      },
      requestFor(caller.rawToken),
    );

    expect((await readCredentials())[0]?.deviceLabel).toBeNull();
  });

  it('given an already-enrolled passkey, when a second registration begins, then it is excluded', async () => {
    const caller = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    const first = await enrolPasskey({ rawToken: caller.rawToken });

    const options = (await actions().beginPasskeyRegistration(
      requestFor(first.rawToken),
    )) as Options & { excludeCredentials: { id: string }[] };

    expect(options.excludeCredentials.map((entry) => entry.id)).toStrictEqual([
      first.authenticator.credentialId,
    ]);
  });
});

describe('the production bindings (§2.2)', () => {
  it('given the REAL limiter, when a passkey assertion is counted, then it answers a verdict and nothing else', async () => {
    // The specs otherwise always inject a limiter. This one calls the production binding, on the
    // real fail-closed stores, so that a default nobody exercises cannot quietly be wrong.
    await expect(checkPasskeyAssertionLimit(adminUserId)).resolves.toMatch(/^(ALLOW|DENY)$/);
  });

  it('given a credential row with NO transports, when an assertion begins, then it is still offered', async () => {
    // `insertAdminCredentials` writes `transports = NULL`, which is what a fixture — and an old
    // row — looks like. A null must not become `undefined` inside the options.
    await insertAdminCredentials(adminUserId, 2);
    const caller = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });

    const options = (await actions().beginAssertion(requestFor(caller.rawToken))) as Options & {
      allowCredentials: { id: string; transports?: string[] }[];
    };
    expect(options.allowCredentials).toHaveLength(2);
    expect(options.allowCredentials[0]?.transports).toStrictEqual([]);
  });

  it('given a context for an AdminUser that no longer exists, when registration begins, then it is the opaque nothing', async () => {
    // Unreachable through the real gate — `loadPrincipal` refuses first — and "unreachable" is
    // exactly the kind of claim that quietly stops being true. The safe answer is: disclose
    // nothing, mint no challenge.
    const stubbedGate = actions({
      assertAdminAction: async () =>
        Promise.resolve({
          adminUserId: '00000000-0000-4000-8000-0000000000ff',
          sessionId: '00000000-0000-4000-8000-0000000000fe',
          role: 'OWNER' as const,
          ip: null,
          userAgent: null,
          mode: 'CONSOLE' as const,
          factors: { google: true, passkey: true, stepUpAt: {} },
          subjectType: 'ADMIN' as const,
        }),
    });

    await expect(stubbedGate.beginPasskeyRegistration(requestFor(null))).rejects.toBeInstanceOf(
      AdminActionDeniedError,
    );
  });
});

describe('the ledger (§2.2, DM-05)', () => {
  it('given a whole enrolment, when the ledger is read, then it carries the action and NO challenge and NO secret', async () => {
    const caller = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    const act = actions();
    const authenticator = createVirtualAuthenticator();

    // Hold on to the ACTUAL minted challenge, so "no challenge in the ledger" is a statement
    // about the nonce itself rather than about a field name that happens not to appear.
    const options = (await act.beginPasskeyRegistration(requestFor(caller.rawToken))) as Options;
    expect(options.challenge).not.toBe('');
    await act.registerPasskey(
      {
        response: authenticator.register({
          challenge: options.challenge,
          origin: RP_ORIGIN,
          rpId: RP_ID,
        }),
        deviceLabel: null,
        allowDuplicateAuthenticator: false,
      },
      requestFor(caller.rawToken),
    );

    const rows = await readAuditRows(adminUserId);
    expect(rows.map((row) => row.action)).toStrictEqual([
      'admin.beginPasskeyRegistration',
      'admin.registerPasskey',
    ]);

    const serialised = JSON.stringify(rows);
    // AC 5: the challenge NEVER appears in any `AuditLog` field — not the value, not the key.
    expect(serialised).not.toContain(options.challenge);
    expect(serialised).not.toContain('pendingChallenge');
    expect(serialised).not.toContain('scrypt$');
    expect(serialised).not.toContain('tokenHash');
  });

  it('given a failing ledger, when a passkey is registered, then the credential is NOT written (DM-05)', async () => {
    const caller = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    const failing = actions({
      auditWriter: () => ({
        writeAuthEvent: async (): Promise<void> => {
          await Promise.resolve();
          throw new Error('ledger unavailable');
        },
      }),
    });

    // The `begin` half fails first, so mint the challenge with a working ledger and then break it.
    const act = actions();
    const authenticator = createVirtualAuthenticator();
    const options = (await act.beginPasskeyRegistration(requestFor(caller.rawToken))) as Options;

    await expect(
      failing.registerPasskey(
        {
          response: authenticator.register({
            challenge: options.challenge,
            origin: RP_ORIGIN,
            rpId: RP_ID,
          }),
          deviceLabel: null,
          allowDuplicateAuthenticator: false,
        },
        requestFor(caller.rawToken),
      ),
    ).rejects.toThrow('ledger unavailable');

    expect(await readCredentials()).toHaveLength(0);
    const row = await sessionRow(caller.sessionId);
    expect(row.factorsJson.passkey).toBe(false);
    // And the token did NOT rotate, so her cookie still works.
    await expect(
      actions().beginPasskeyRegistration(requestFor(caller.rawToken)),
    ).resolves.toBeDefined();
  });

  it('given POSTGRES ITSELF refusing the audit INSERT, when a passkey is registered, then everything rolls back', async () => {
    const caller = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
    const act = actions();
    const authenticator = createVirtualAuthenticator();
    const options = (await act.beginPasskeyRegistration(requestFor(caller.rawToken))) as Options;

    const broken = actions({
      auditWriter: (executor) => {
        const real = createAdminAuthAuditWriter(executor);
        return {
          writeAuthEvent: async (input) =>
            real.writeAuthEvent({ ...input, entityId: 'not-a-uuid' }),
        };
      },
    });

    await expect(
      broken.registerPasskey(
        {
          response: authenticator.register({
            challenge: options.challenge,
            origin: RP_ORIGIN,
            rpId: RP_ID,
          }),
          deviceLabel: null,
          allowDuplicateAuthenticator: false,
        },
        requestFor(caller.rawToken),
      ),
    ).rejects.toThrow();

    expect(await readCredentials()).toHaveLength(0);
    expect((await sessionRow(caller.sessionId)).factorsJson.passkey).toBe(false);
  });
});

describe('the gate is the only door (§4.1, AC-S5)', () => {
  it('given no session, when any ceremony is called, then it is refused opaquely', async () => {
    const anonymous = requestFor(null);
    const act = actions();

    await expect(act.beginPasskeyRegistration(anonymous)).rejects.toBeInstanceOf(
      AdminActionDeniedError,
    );
    await expect(act.beginAssertion(anonymous)).rejects.toBeInstanceOf(AdminActionDeniedError);
    await expect(
      act.registerPasskey(
        { response: {}, deviceLabel: null, allowDuplicateAuthenticator: false },
        anonymous,
      ),
    ).rejects.toBeInstanceOf(AdminActionDeniedError);
    await expect(act.assertPasskey({ response: {} }, anonymous)).rejects.toBeInstanceOf(
      AdminActionDeniedError,
    );
    await expect(
      act.stepUp({ actionClass: 'PRICE', response: {} }, anonymous),
    ).rejects.toBeInstanceOf(AdminActionDeniedError);
  });

  it.each([
    ['a hostile Origin', 'https://evil.example'],
    ['no Origin at all', null],
  ])('given %s, when a ceremony is called, then it is refused (AC-S7)', async (_label, origin) => {
    const caller = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });

    await expect(
      actions().beginPasskeyRegistration({ ...requestFor(caller.rawToken), origin }),
    ).rejects.toBeInstanceOf(AdminActionDeniedError);
  });

  it('given a setup-incomplete owner, when admin.stepUp is called, then the gate refuses it before any ceremony', async () => {
    await insertAdminCredentials(adminUserId, 1);
    const caller = await insertAdminSession({ adminUserId, factorsJson: FULL_FACTORS });

    await expect(
      actions().stepUp({ actionClass: 'PRICE', response: {} }, requestFor(caller.rawToken)),
    ).rejects.toBeInstanceOf(AdminActionDeniedError);
  });

  it('given the specs, when they are read, then the guarded classes are declared unconditionally (§1 trap 2)', () => {
    expect(REGISTER_PASSKEY_SPEC).toStrictEqual({
      name: 'admin.registerPasskey',
      mutating: true,
      guarded: 'CREDENTIAL',
    });
    expect(BEGIN_PASSKEY_REGISTRATION_SPEC.guarded).toBeUndefined();
    expect(BEGIN_ASSERTION_SPEC.guarded).toBeUndefined();
    expect(ASSERT_PASSKEY_SPEC.guarded).toBeUndefined();
    expect(STEP_UP_SPEC.guarded).toBeUndefined();
    for (const spec of [
      BEGIN_PASSKEY_REGISTRATION_SPEC,
      REGISTER_PASSKEY_SPEC,
      BEGIN_ASSERTION_SPEC,
      ASSERT_PASSKEY_SPEC,
      STEP_UP_SPEC,
    ]) {
      expect(spec.mutating).toBe(true);
    }
  });

  // Phase 32c FILLED the registry, exactly as 31b's comment promised ("Phase 32 fills it").
  // This spec imports no action module, so nothing has registered in ITS module graph — which is
  // the honest statement now: the registry is a live projection of what has been defined, and
  // the snapshot it hands back is still frozen so nobody can push onto it.
  it('given no action module is imported, when the registry is read, then the frozen snapshot is empty (AC 10)', () => {
    expect(adminActionRegistry()).toStrictEqual({});
    expect(Object.isFrozen(adminActionRegistry())).toBe(true);
  });
});

/* ---- helpers that need the module-scope `adminUserId` ----------------------------------------- */

type CredentialRow = {
  deviceLabel: string | null;
  aaguid: string | null;
  signCount: number;
  lastUsedAt: string | null;
  revokedAt: string | null;
};

async function readCredentials(): Promise<CredentialRow[]> {
  const { consoleDatabase } = await import('../../apps/console/src/server/database');
  const { sql } = await import('drizzle-orm');
  const result = await consoleDatabase.db.execute(
    sql`SELECT * FROM "AdminCredential" WHERE "adminUserId" = ${adminUserId} ORDER BY "createdAt", "id"`,
  );
  return result.rows as unknown as CredentialRow[];
}

/** Two passkeys, codes acknowledged, and a session that has just asserted one of them. */
async function fullyEnrolledAndAsserted(options?: { readonly signCount?: number }): Promise<{
  sessionId: string;
  assertedToken: string;
  authenticator: ReturnType<typeof createVirtualAuthenticator>;
}> {
  const bootstrap = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
  const first = await enrolPasskey({ rawToken: bootstrap.rawToken });
  await enrolPasskey({
    rawToken: first.rawToken,
    authenticator: createVirtualAuthenticator({
      aaguid: Uint8Array.from({ length: 16 }, () => 3),
    }),
    deviceLabel: 'A second device',
  });

  const { consoleDatabase } = await import('../../apps/console/src/server/database');
  const { sql } = await import('drizzle-orm');
  await consoleDatabase.db.execute(
    sql`UPDATE "AdminUser" SET "recoveryCodesAcknowledgedAt" = now() WHERE "id" = ${adminUserId}`,
  );

  const signIn = await insertAdminSession({ adminUserId, factorsJson: GOOGLE_ONLY });
  const asserted = await assertPasskey({
    rawToken: signIn.rawToken,
    authenticator: first.authenticator,
    signCount: options?.signCount ?? 11,
  });

  return {
    sessionId: signIn.sessionId,
    assertedToken: asserted.rawToken,
    authenticator: first.authenticator,
  };
}
