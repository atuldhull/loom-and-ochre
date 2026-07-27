import 'server-only';

import {
  isSignCountRegression,
  parseAdminFactors,
  takePendingChallenge,
  withPasskeyFactor,
  withPendingChallenge,
  withStepUp,
  type AdminActionSpec,
  type AdminFactors,
  type GuardedActionClass,
  type StoredCredential,
  type WebAuthnPort,
  type WebAuthnRelyingParty,
} from '@repo/core/authz';
import {
  createAdminCredentialStore,
  type AdminCredentialRecord,
} from '@repo/db/repositories/admin-credential';
import {
  createAdminSessionStore,
  type AdminSessionRecord,
} from '@repo/db/repositories/admin-session';
import { createAdminUserStore } from '@repo/db/repositories/admin-user';

import {
  ADMIN_ASSERT_PASSKEY_ACTION,
  ADMIN_BEGIN_ASSERTION_ACTION,
  ADMIN_BEGIN_PASSKEY_REGISTRATION_ACTION,
  ADMIN_CREDENTIAL_REJECTED_ACTION,
  ADMIN_REGISTER_PASSKEY_ACTION,
  ADMIN_REVOKE_CREDENTIAL_ACTION,
  ADMIN_STEP_UP_ACTION,
  createAdminAuthAuditWriter,
} from '../server/audit';
import { adminAlerts } from '../server/alerts';
import { consoleDatabase } from '../server/database';
import { assertionLimitResetAt, checkAdminSignInLimit } from '../server/rate-limit';
import { adminRelyingParty, adminWebAuthn, resolveAdminRelyingParty } from '../server/webauthn';
import { rotateSessionToken } from '../server/session';

import {
  assertAdminAction as defaultAssertAdminAction,
  opaqueDenial,
  type AdminActionRequest,
  type AdminContext,
  type AssertAdminAction,
} from './_guard';

/**
 * THE FIVE PASSKEY CEREMONIES (phase 31c §2.2; `SEC-215`…`SEC-217`, `SEC-231`, `SEC-ADM-04`…`07`).
 *
 * `admin.beginPasskeyRegistration` · `admin.registerPasskey` · `admin.beginAssertion` ·
 * `admin.assertPasskey` · `admin.stepUp(actionClass)`.
 *
 * **THE FIVE RULES, and every one of them is a spec:**
 *
 * 1. **Every action's first line is `assertAdminAction(spec, request)`.** Nothing skips it,
 *    including the bootstrap ceremonies — the GATE is what decides they are bootstrap
 *    (`BOOTSTRAP_ALLOWED`), and an `if (isBootstrap)` in here would be a second authorisation
 *    matrix. There is no `mutation()` wrapper yet; phase 32 builds one on top of the gate.
 * 2. **The challenge is minted SERVER-SIDE, is single-use and lives 120 s.** It is never read
 *    from the client and never logged. `core/authz/ceremony.ts` makes the single-use property
 *    structural: taking the challenge returns the factors that no longer carry it.
 * 3. **Every privilege change rotates the token and keeps `Session.id`** (`SEC-230`). One rotate
 *    path, inside the same transaction as the factors and the ledger row.
 * 4. **`admin.assertPasskey` writes NO `stepUpAt` entry** (`SEC-231`; PRD §5.2.1's flow diagram
 *    says otherwise and is wrong — see `core/authz/ceremony.ts`). `admin.stepUp` writes exactly
 *    one class.
 * 5. **One `AuditLog` row per action, in the SAME transaction** (DM-05). If the ledger write
 *    fails, the mutation fails.
 *
 * **Nothing in this file logs.** Not a challenge, not a token, not a public key.
 */

/* -------------------------------------------------------------------------------------------- */
/* The specs                                                                                      */
/* -------------------------------------------------------------------------------------------- */

/**
 * They are NOT in `ADMIN_ACTION_REGISTRY` — that stays `{}` until phase 32 — but they are the
 * shape the registry will hold.
 *
 * **`admin.registerPasskey` is declared `guarded: 'CREDENTIAL'` UNCONDITIONALLY** (§1 trap 2).
 * `SEC-ADM-05` read literally forbids the very enrolment `PAGE-ADM-02` requires; 31a resolved it
 * with `BOOTSTRAP_ALLOWED` / `SETUP_ALLOWED`, and **the gate is the only place that
 * conditionality is allowed to live.** During bootstrap and setup the gate exempts the name
 * before it ever reaches the step-up test; afterwards, enrolling a third passkey demands a fresh
 * `CREDENTIAL` assertion like every other credential change.
 */
export const BEGIN_PASSKEY_REGISTRATION_SPEC: AdminActionSpec = {
  name: ADMIN_BEGIN_PASSKEY_REGISTRATION_ACTION,
  mutating: true,
};
export const REGISTER_PASSKEY_SPEC: AdminActionSpec = {
  name: ADMIN_REGISTER_PASSKEY_ACTION,
  mutating: true,
  guarded: 'CREDENTIAL',
};
export const BEGIN_ASSERTION_SPEC: AdminActionSpec = {
  name: ADMIN_BEGIN_ASSERTION_ACTION,
  mutating: true,
};
export const ASSERT_PASSKEY_SPEC: AdminActionSpec = {
  name: ADMIN_ASSERT_PASSKEY_ACTION,
  mutating: true,
};
/**
 * `admin.stepUp` carries no `guarded` class of its own, and is in neither exemption list. It is
 * the ceremony that SATISFIES a step-up, so requiring one to reach it would be a loop; and it
 * needs the passkey factor and a finished setup, which is exactly what steps 3 and 4 enforce.
 */
export const STEP_UP_SPEC: AdminActionSpec = {
  name: ADMIN_STEP_UP_ACTION,
  mutating: true,
};
/**
 * `admin.revokeCredential` (phase 31d §2.2; AC-02.4, `SEC-ADM-16`, `SEC-ADM-17`).
 *
 * **`guarded: 'CREDENTIAL'` UNCONDITIONALLY, and it is in NEITHER exemption list.** During setup
 * there is nothing to revoke; afterwards §25.9's `SEC-ADM-17` requires a fresh assertion for
 * every action on that page. **There is no `if` in the action** — the gate decides when the class
 * bites, exactly as it does for `admin.registerPasskey`.
 */
export const REVOKE_CREDENTIAL_SPEC: AdminActionSpec = {
  name: ADMIN_REVOKE_CREDENTIAL_ACTION,
  mutating: true,
  guarded: 'CREDENTIAL',
};

/* -------------------------------------------------------------------------------------------- */
/* The named domain errors                                                                        */
/* -------------------------------------------------------------------------------------------- */

/**
 * `_context.md` §8: errors are NAMED DOMAIN ERRORS WITH A CODE, mapped to honest copy — never
 * "an error occurred", never a stack trace, never the library's own message (which can quote the
 * payload it was handed).
 *
 * These reach a fully-authenticated-or-bootstrapping owner at her own Console, so they may say
 * what happened. Everything a STRANGER can provoke is `assertAdminAction`'s one opaque denial,
 * thrown before any of this code runs.
 */
export type AdminAuthErrorCode =
  | 'PASSKEY_CEREMONY_EXPIRED'
  | 'PASSKEY_VERIFICATION_FAILED'
  | 'NO_PASSKEY_REGISTERED'
  | 'DUPLICATE_AUTHENTICATOR'
  | 'CLONED_AUTHENTICATOR'
  | 'ASSERTION_RATE_LIMITED'
  /**
   * AC-02.4 / `SEC-ADM-16`: the last non-revoked passkey cannot be removed. The refusal is
   * SERVER-SIDE and it is the same refusal whether the button was on screen or the endpoint was
   * `curl`'d — hiding a button is not security.
   */
  | 'LAST_PASSKEY';

export class AdminAuthError extends Error {
  public readonly code: AdminAuthErrorCode;
  /** `ASSERTION_RATE_LIMITED` only: when the fixed window ends, for "Try again after 14:20." */
  public readonly retryAt: Date | null;

  public constructor(code: AdminAuthErrorCode, retryAt: Date | null = null) {
    super(code);
    this.name = 'AdminAuthError';
    this.code = code;
    this.retryAt = retryAt;
    Object.setPrototypeOf(this, AdminAuthError.prototype);
  }
}

/* -------------------------------------------------------------------------------------------- */
/* Inputs                                                                                         */
/* -------------------------------------------------------------------------------------------- */

/** The browser's `PublicKeyCredential`, as JSON. UNTRUSTED — the port validates every field. */
export type CeremonyResponse = Readonly<Record<string, unknown>>;

export type RegisterPasskeyInput = {
  readonly response: CeremonyResponse;
  /** `AdminCredential.deviceLabel` — "My phone", "The key in the kitchen drawer". Hers to name. */
  readonly deviceLabel: string | null;
  /**
   * `PAGE-ADM-02`'s **`Add it anyway`**. It is a SAFETY confirmation, not an authorisation
   * claim: it cannot make a denied action allowed, only a warned-about one proceed. AC-S5's
   * forbidden fields (`isAdmin`, `role`, `mode`, `stepUp`, `confirmed`) are about authorisation
   * and none of them is readable anywhere in this build.
   */
  readonly allowDuplicateAuthenticator: boolean;
};

export type AssertPasskeyInput = { readonly response: CeremonyResponse };

export type StepUpInput = {
  readonly actionClass: GuardedActionClass;
  readonly response: CeremonyResponse;
};

/** Every privilege change hands back the rotated cookie the caller must return to the browser. */
export type RotatedSessionResult = { readonly rawToken: string };

/* -------------------------------------------------------------------------------------------- */
/* Dependencies                                                                                   */
/* -------------------------------------------------------------------------------------------- */

export type AdminAuthActionDeps = {
  readonly assertAdminAction: AssertAdminAction;
  readonly webauthn: WebAuthnPort;
  readonly relyingParty: WebAuthnRelyingParty;
  readonly auditWriter: typeof createAdminAuthAuditWriter;
  readonly alerts: Pick<typeof adminAlerts, 'writeClonedAuthenticator'>;
  /** `SEC-ADM-04`: 5 assertions / 5 min / ACCOUNT, through phase 30's fail-closed limiter. */
  readonly checkAssertionLimit: (adminUserId: string) => Promise<'ALLOW' | 'DENY'>;
  readonly now: () => Date;
};

const DEFAULT_DEPS: AdminAuthActionDeps = {
  assertAdminAction: defaultAssertAdminAction,
  webauthn: adminWebAuthn,
  relyingParty: adminRelyingParty,
  auditWriter: createAdminAuthAuditWriter,
  alerts: adminAlerts,
  checkAssertionLimit: checkPasskeyAssertionLimit,
  now: () => new Date(),
};

/**
 * `SEC-ADM-04`'s bucket on the real, fail-closed stores. Named rather than inlined so that a spec
 * can call the PRODUCTION binding — the specs otherwise always inject a limiter, and a default
 * nobody ever exercises is a default nobody notices is wrong.
 */
export async function checkPasskeyAssertionLimit(adminUserId: string): Promise<'ALLOW' | 'DENY'> {
  return checkAdminSignInLimit('ASSERTION_PER_ACCOUNT', adminUserId);
}

/* -------------------------------------------------------------------------------------------- */

const sessions = createAdminSessionStore(consoleDatabase.db);
const credentials = createAdminCredentialStore(consoleDatabase.db);
const admins = createAdminUserStore(consoleDatabase.db);

/** The stored half of a passkey, as the port sees it. `revokedAt` rows never reach here. */
function toStoredCredential(row: AdminCredentialRecord): StoredCredential {
  return {
    credentialId: row.credentialId,
    publicKey: row.publicKey,
    signCount: row.signCount,
    ...(row.transports === null ? {} : { transports: row.transports }),
  };
}

async function liveCredentials(adminUserId: string): Promise<readonly AdminCredentialRecord[]> {
  const all = await credentials.listForAdmin(adminUserId);
  return all.filter((row) => row.revokedAt === null);
}

/**
 * The session row behind the context. The gate has already proven the caller holds its cookie;
 * this reads the `factorsJson` the ceremony has to move on. A row that vanished between the two
 * reads is the same opaque nothing every other refusal is.
 */
async function loadSessionRow(context: AdminContext): Promise<AdminSessionRecord> {
  const record = await sessions.findById(context.sessionId);
  if (record === null) throw opaqueDenial();
  return record;
}

/** The `id` the browser says it asserted with. Untrusted, and only ever used as a lookup key. */
function credentialIdFrom(response: CeremonyResponse): string | null {
  const id = response.id;
  return typeof id === 'string' && id !== '' ? id : null;
}

export function createAdminAuthActions(overrides: Partial<AdminAuthActionDeps> = {}) {
  const deps: AdminAuthActionDeps = { ...DEFAULT_DEPS, ...overrides };

  /**
   * Persist the factors a failed ceremony leaves behind — the challenge cleared, and nothing
   * else changed. It runs OUTSIDE a transaction on purpose: it is the only write on a failure
   * path, there is no mutation for it to be atomic with, and a challenge that survived a failed
   * attempt would be a challenge an attacker could keep guessing against.
   */
  async function burnChallenge(sessionId: string, factors: AdminFactors): Promise<void> {
    await sessions.update(sessionId, { factorsJson: factors });
  }

  /**
   * Mint a challenge, store it on the session, write the ledger row — one transaction.
   * Shared by the two `begin` ceremonies, because they differ only in which options they mint.
   */
  async function beginCeremony(input: {
    readonly context: AdminContext;
    readonly action:
      typeof ADMIN_BEGIN_PASSKEY_REGISTRATION_ACTION | typeof ADMIN_BEGIN_ASSERTION_ACTION;
    readonly challenge: string;
    readonly factors: AdminFactors;
    readonly at: Date;
  }): Promise<void> {
    await consoleDatabase.db.transaction(async (tx) => {
      await createAdminSessionStore(tx).update(input.context.sessionId, {
        factorsJson: withPendingChallenge(input.factors, input.challenge, input.at),
      });
      await deps.auditWriter(tx).writeAuthEvent({
        action: input.action,
        adminUserId: input.context.adminUserId,
        entityType: 'AdminUser',
        entityId: input.context.adminUserId,
        at: input.at,
        ip: input.context.ip,
        userAgent: input.context.userAgent,
      });
    });
  }

  /**
   * Verify one assertion — the half `admin.assertPasskey` and `admin.stepUp` share.
   *
   * It burns the challenge on EVERY exit, applies the cloned-authenticator rule, and returns the
   * row plus the counter to persist. It writes nothing else: the caller owns the transaction,
   * because what an assertion MEANS (a factor, or a step-up for one class) is the caller's
   * business and this function has no opinion about it.
   */
  async function verifyOneAssertion(input: {
    readonly context: AdminContext;
    readonly record: AdminSessionRecord;
    readonly response: CeremonyResponse;
    readonly at: Date;
  }): Promise<{
    readonly credential: AdminCredentialRecord;
    readonly factors: AdminFactors;
    readonly newSignCount: number;
  }> {
    const { challenge, factors } = takePendingChallenge(
      parseAdminFactors(input.record.factorsJson),
      input.at,
    );

    if (challenge === null) {
      await burnChallenge(input.context.sessionId, factors);
      throw new AdminAuthError('PASSKEY_CEREMONY_EXPIRED');
    }

    const presentedId = credentialIdFrom(input.response);
    const stored = presentedId === null ? null : await credentials.findByCredentialId(presentedId);
    // Not ours, revoked, or unknown — one answer for all three. Which of them it was is exactly
    // the kind of detail `SEC-228` says we do not hand out.
    if (
      stored === null ||
      stored.revokedAt !== null ||
      stored.adminUserId !== input.context.adminUserId
    ) {
      await burnChallenge(input.context.sessionId, factors);
      throw new AdminAuthError('PASSKEY_VERIFICATION_FAILED');
    }

    const verification = await deps.webauthn.verifyAssertion({
      rp: await resolveAdminRelyingParty(deps.relyingParty),
      expectedChallenge: challenge,
      credential: toStoredCredential(stored),
      response: input.response,
    });

    if (!verification.verified) {
      await burnChallenge(input.context.sessionId, factors);
      throw new AdminAuthError('PASSKEY_VERIFICATION_FAILED');
    }

    // ---- The cloned-authenticator rule (§2.1). ------------------------------------------------
    // A counter that did not move is a replay or a second copy of a key that is supposed to be
    // unextractable. REJECT, REVOKE, ALERT — and `0 → 0` is not a regression, because most
    // platform passkeys never count at all.
    if (isSignCountRegression(stored.signCount, verification.newSignCount)) {
      await consoleDatabase.db.transaction(async (tx) => {
        const store = createAdminSessionStore(tx);
        await store.update(input.context.sessionId, { factorsJson: factors });
        await store.revoke(input.context.sessionId, input.at);
        await deps.auditWriter(tx).writeAuthEvent({
          // A REFUSED credential is its own row shape, following 30e's `admin.signInRejected`
          // precedent: an accepted assertion and a rejected one must never look the same.
          action: ADMIN_CREDENTIAL_REJECTED_ACTION,
          adminUserId: input.context.adminUserId,
          entityType: 'AdminCredential',
          entityId: stored.id,
          at: input.at,
          ip: input.context.ip,
          userAgent: input.context.userAgent,
          detail: { credentialId: stored.credentialId },
        });
      });

      await deps.alerts.writeClonedAuthenticator({
        adminUserId: input.context.adminUserId,
        credentialId: stored.credentialId,
        ip: input.context.ip,
        userAgent: input.context.userAgent,
        city: input.record.city,
      });

      throw new AdminAuthError('CLONED_AUTHENTICATOR');
    }

    return { credential: stored, factors, newSignCount: verification.newSignCount };
  }

  return {
    /**
     * `admin.beginPasskeyRegistration` — mint the creation options and remember the challenge.
     *
     * `excludeCredentials` carries every live passkey so the authenticator itself refuses to
     * enrol twice; the same-AAGUID warning below catches the case where a DIFFERENT credential
     * on the SAME phone would otherwise satisfy `SEC-217` on paper and not in life.
     */
    async beginPasskeyRegistration(
      request: AdminActionRequest,
    ): Promise<Readonly<Record<string, unknown>>> {
      const context = await deps.assertAdminAction(BEGIN_PASSKEY_REGISTRATION_SPEC, request);
      const at = deps.now();

      const profile = await admins.findProfileById(context.adminUserId);
      if (profile === null) throw opaqueDenial();

      const record = await loadSessionRow(context);
      const existing = await liveCredentials(context.adminUserId);

      const options = await deps.webauthn.createRegistrationOptions({
        rp: await resolveAdminRelyingParty(deps.relyingParty),
        adminUserId: context.adminUserId,
        displayName: profile.displayName,
        excludeCredentials: existing.map(toStoredCredential),
      });

      await beginCeremony({
        context,
        action: ADMIN_BEGIN_PASSKEY_REGISTRATION_ACTION,
        challenge: options.challenge,
        factors: parseAdminFactors(record.factorsJson),
        at,
      });

      return options.optionsJson;
    },

    /**
     * `admin.registerPasskey` — verify the ceremony, store the credential, **lift
     * `factors.passkey`** and rotate the token.
     *
     * The factor is lifted because the registration ceremony is `userVerification: 'required'`
     * and therefore proves possession at least as strongly as an assertion does. Without it,
     * setup deadlocks (see `core/authz/ceremony.ts`).
     */
    async registerPasskey(
      input: RegisterPasskeyInput,
      request: AdminActionRequest,
    ): Promise<RotatedSessionResult> {
      const context = await deps.assertAdminAction(REGISTER_PASSKEY_SPEC, request);
      const at = deps.now();
      const record = await loadSessionRow(context);

      const { challenge, factors } = takePendingChallenge(
        parseAdminFactors(record.factorsJson),
        at,
      );
      if (challenge === null) {
        await burnChallenge(context.sessionId, factors);
        throw new AdminAuthError('PASSKEY_CEREMONY_EXPIRED');
      }

      const verification = await deps.webauthn.verifyRegistration({
        rp: await resolveAdminRelyingParty(deps.relyingParty),
        expectedChallenge: challenge,
        response: input.response,
      });

      if (!verification.verified) {
        await burnChallenge(context.sessionId, factors);
        throw new AdminAuthError('PASSKEY_VERIFICATION_FAILED');
      }

      // `PAGE-ADM-02`: "Use a different device. If both passkeys live on the same phone and the
      // phone is lost, you have lost both." A null AAGUID never matches — two authenticators
      // that both declined to identify themselves are not evidence of one phone.
      const existing = await liveCredentials(context.adminUserId);
      const sameDevice =
        verification.aaguid !== null && existing.some((row) => row.aaguid === verification.aaguid);
      if (sameDevice && !input.allowDuplicateAuthenticator) {
        await burnChallenge(context.sessionId, factors);
        throw new AdminAuthError('DUPLICATE_AUTHENTICATOR');
      }

      const rotated = await consoleDatabase.db.transaction(async (tx) => {
        await createAdminCredentialStore(tx).insert({
          adminUserId: context.adminUserId,
          credentialId: verification.credentialId,
          publicKey: verification.publicKey,
          signCount: verification.signCount,
          transports: verification.transports,
          aaguid: verification.aaguid,
          deviceLabel: input.deviceLabel,
        });

        await createAdminSessionStore(tx).update(context.sessionId, {
          // The passkey factor rises; NO `stepUpAt` entry is written by any registration.
          factorsJson: withPasskeyFactor(factors),
        });
        // SEC-230: the privilege changed, so the token does — same row, new bearer value, and
        // inside this transaction so the two can never disagree.
        const token = await rotateSessionToken(context.sessionId, tx);

        await deps.auditWriter(tx).writeAuthEvent({
          action: ADMIN_REGISTER_PASSKEY_ACTION,
          adminUserId: context.adminUserId,
          entityType: 'AdminCredential',
          entityId: context.adminUserId,
          at,
          ip: context.ip,
          userAgent: context.userAgent,
          detail: { credentialId: verification.credentialId },
        });

        return token;
      });

      return { rawToken: rotated.rawToken };
    },

    /**
     * `admin.beginAssertion` — the rate-limited half of the sign-in step (`SEC-ADM-04`).
     *
     * The limiter runs BEFORE anything else this action does, is keyed on the ACCOUNT rather
     * than the IP (the second factor of one account is what is being protected, and an attacker
     * holding her cookie can change networks freely), and **fails closed** — phase 30's limiter,
     * not a second one.
     */
    async beginAssertion(request: AdminActionRequest): Promise<Readonly<Record<string, unknown>>> {
      const context = await deps.assertAdminAction(BEGIN_ASSERTION_SPEC, request);
      const at = deps.now();

      if ((await deps.checkAssertionLimit(context.adminUserId)) === 'DENY') {
        throw new AdminAuthError('ASSERTION_RATE_LIMITED', assertionLimitResetAt(at.getTime()));
      }

      const live = await liveCredentials(context.adminUserId);
      if (live.length === 0) {
        // `PAGE-ADM-01`: "This account has no passkey yet. Use a recovery code to register one."
        throw new AdminAuthError('NO_PASSKEY_REGISTERED');
      }

      const record = await loadSessionRow(context);
      const options = await deps.webauthn.createAssertionOptions({
        rp: await resolveAdminRelyingParty(deps.relyingParty),
        allowCredentials: live.map(toStoredCredential),
      });

      await beginCeremony({
        context,
        action: ADMIN_BEGIN_ASSERTION_ACTION,
        challenge: options.challenge,
        factors: parseAdminFactors(record.factorsJson),
        at,
      });

      return options.optionsJson;
    },

    /**
     * `admin.assertPasskey` — the second factor at sign-in.
     *
     * **It writes NO `stepUpAt` entry** (`SEC-231`, §1 trap 3). PRD §5.2.1's flow diagram says
     * `factors.stepUpAt = now` here; it was written when `stepUpAt` was one global instant, and
     * obeying it would hand a fresh sign-in fifteen minutes of unguarded refunds.
     */
    async assertPasskey(
      input: AssertPasskeyInput,
      request: AdminActionRequest,
    ): Promise<RotatedSessionResult> {
      const context = await deps.assertAdminAction(ASSERT_PASSKEY_SPEC, request);
      const at = deps.now();
      const record = await loadSessionRow(context);

      const { credential, factors, newSignCount } = await verifyOneAssertion({
        context,
        record,
        response: input.response,
        at,
      });

      const rotated = await consoleDatabase.db.transaction(async (tx) => {
        await createAdminCredentialStore(tx).recordUse(credential.id, newSignCount, at);
        await createAdminSessionStore(tx).update(context.sessionId, {
          factorsJson: withPasskeyFactor(factors),
        });
        const token = await rotateSessionToken(context.sessionId, tx);

        await deps.auditWriter(tx).writeAuthEvent({
          action: ADMIN_ASSERT_PASSKEY_ACTION,
          adminUserId: context.adminUserId,
          entityType: 'AdminCredential',
          entityId: credential.id,
          at,
          ip: context.ip,
          userAgent: context.userAgent,
          detail: { credentialId: credential.credentialId },
        });

        return token;
      });

      return { rawToken: rotated.rawToken };
    },

    /**
     * `admin.stepUp(actionClass)` — a fresh assertion for **one** class (`SEC-ADM-07`).
     *
     * It writes exactly one entry. **It never writes two, and it never writes all nine**: a
     * fresh `PRICE` assertion must not silently authorise a `REFUND`. There is no UI for this in
     * 31c; phase 32 wires the prompt.
     */
    async stepUp(input: StepUpInput, request: AdminActionRequest): Promise<RotatedSessionResult> {
      const context = await deps.assertAdminAction(STEP_UP_SPEC, request);
      const at = deps.now();
      const record = await loadSessionRow(context);

      const { credential, factors, newSignCount } = await verifyOneAssertion({
        context,
        record,
        response: input.response,
        at,
      });

      const rotated = await consoleDatabase.db.transaction(async (tx) => {
        await createAdminCredentialStore(tx).recordUse(credential.id, newSignCount, at);
        await createAdminSessionStore(tx).update(context.sessionId, {
          factorsJson: withStepUp(factors, input.actionClass, at),
        });
        const token = await rotateSessionToken(context.sessionId, tx);

        await deps.auditWriter(tx).writeAuthEvent({
          action: ADMIN_STEP_UP_ACTION,
          adminUserId: context.adminUserId,
          entityType: 'AdminUser',
          entityId: context.adminUserId,
          at,
          ip: context.ip,
          userAgent: context.userAgent,
          detail: { actionClass: input.actionClass },
        });

        return token;
      });

      return { rawToken: rotated.rawToken };
    },

    /**
     * `admin.revokeCredential` — remove one passkey, **never the last one** (AC-02.4).
     *
     * The refusal is a NAMED domain error carrying `SEC-ADM-16`'s exact sentence, because only a
     * fully-authenticated owner with a fresh `CREDENTIAL` step-up can ever reach it — a stranger
     * is refused by the gate long before, with the one opaque denial.
     *
     * The count is re-read INSIDE the transaction, so the decision and the write see the same
     * snapshot. Two revocations issued in the same instant, each with its own fresh step-up,
     * could in principle both observe two live rows under READ COMMITTED; that requires the owner
     * to perform two passkey ceremonies simultaneously, and the recovery codes remain the way
     * back. Noted rather than solved with a lock nobody can explain in five years.
     */
    async revokeCredential(
      input: { readonly credentialId: string },
      request: AdminActionRequest,
    ): Promise<void> {
      const context = await deps.assertAdminAction(REVOKE_CREDENTIAL_SPEC, request);
      const at = deps.now();

      await consoleDatabase.db.transaction(async (tx) => {
        const store = createAdminCredentialStore(tx);
        const live = (await store.listForAdmin(context.adminUserId)).filter(
          (row) => row.revokedAt === null,
        );

        // OWNERSHIP, server-side, against the database. A credential belonging to somebody else —
        // or one that is already revoked — is the same opaque nothing every other refusal is.
        const target = live.find((row) => row.id === input.credentialId);
        if (target === undefined) throw opaqueDenial();

        // AC-02.4 / `SEC-ADM-16`. Checked here and not in the UI: hiding the button is not it.
        if (live.length <= 1) throw new AdminAuthError('LAST_PASSKEY');

        await store.revoke(target.id, at);
        await deps.auditWriter(tx).writeAuthEvent({
          action: ADMIN_REVOKE_CREDENTIAL_ACTION,
          adminUserId: context.adminUserId,
          entityType: 'AdminCredential',
          entityId: target.id,
          at,
          ip: context.ip,
          userAgent: context.userAgent,
          detail: { credentialId: target.credentialId },
        });
      });
    },
  };
}

/** The ceremonies, bound to the real gate, the real port and the real ledger. */
export const adminAuthActions = createAdminAuthActions();
