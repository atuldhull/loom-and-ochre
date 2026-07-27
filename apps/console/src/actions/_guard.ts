import 'server-only';

import {
  evaluateAdminAction,
  parseAdminFactors,
  sessionHasDrifted,
  withoutStepUp,
  type AdminActionSpec,
  type AdminDenialCode,
  type AdminFactors,
  type AdminPrincipal,
  type AdminRole,
  RECOVERY_COOLDOWN_HOURS,
} from '@repo/core/authz';
import {
  createAdminSessionStore,
  type AdminSessionRecord,
} from '@repo/db/repositories/admin-session';
import { createAdminUserStore } from '@repo/db/repositories/admin-user';

import { env } from '../env';
import { adminAlerts } from '../server/alerts';
import { adminDenialAudit, type AdminDenialAuditWriter } from '../server/audit';
import { consoleDatabase } from '../server/database';
import { recordFailedAdminLoginBurst, shouldWriteSessionDriftAlert } from '../server/rate-limit';
import { requestIdentity } from '../server/request-identity';
import { loadAdminSession, readAdminSessionCookie, touchAdminSession } from '../server/session';

/**
 * `assertAdminAction` — THE ONE SERVER-SIDE GATE (phase 31b §2.3; `SEC-226`…`SEC-228`, AC-S1…S7).
 *
 * Every admin server action's first line is a direct `await assertAdminAction(spec, request)`.
 * There is no `mutation()` wrapper yet — phase 32 builds one **on top of** this — and there is no
 * second way in.
 *
 * `SEC-226` / CVE-2025-29927: **middleware is never the gate.** Middleware redirects humans; this
 * function refuses attackers, in the action, on every call, from the database.
 *
 * **THE ORDER BELOW IS THE SECURITY PROPERTY.** Origin → cookie → row → the three clocks →
 * `SEC-232` drift → principal FROM THE DATABASE → `evaluateAdminAction` → touch or throw. Read
 * §2.3 before moving one of them.
 *
 * **The payload is never read.** `{isAdmin, role, mode, confirmed, stepUp}` are not merely
 * ignored — there is no parameter here that could carry them (AC-S5). Everything this function
 * knows, it read from Postgres.
 */

/** The actor block every `AuditLog` row is written from. `mode` is `CONSOLE`; Studio is D4's. */
export type AdminContext = {
  readonly adminUserId: string;
  readonly sessionId: string;
  /** Carried for phase 32's capability matrix. Nothing here branches on it (§13.7). */
  readonly role: AdminRole;
  readonly ip: string | null;
  readonly userAgent: string | null;
  readonly mode: 'CONSOLE';
  /**
   * **Added in 32c, and it is the whole reason `defineAction` can DERIVE a mode rather than
   * assert one.** `deriveMode` (32a, `FR-MODE-002`) takes the session's subject type, its role
   * and its factors; two of the three were already here and the third was not, so the kernel
   * would have had to hand-write `{ google: true, passkey: true }` — which is an assertion
   * dressed as a derivation. These are the factors this gate read FROM THE DATABASE, after
   * `parseAdminFactors` and after `SEC-232`'s drift clearing.
   */
  readonly factors: AdminFactors;
  /**
   * Always `'ADMIN'`, and it is a fact rather than a constant: `findByTokenHash` selects
   * `WHERE "subjectType" = 'ADMIN'`, so a customer's session token resolves to `null` here and
   * never reaches this line (E-6). It is carried so `deriveMode` is fed a real value.
   */
  readonly subjectType: 'ADMIN';
};

/**
 * The request, reduced to the four things the gate reads.
 *
 * **This is a deliberate deviation from §2.3's one-argument signature**, and it is phase 30d/30e's
 * ruling applied again: every auth-path module in this app takes a plain `Request` rather than
 * `next/headers`, so that the whole gate is callable from a spec with an ordinary `Request` and
 * nothing on this path depends on Next's request scope. `adminActionRequest(request)` builds one.
 */
export type AdminActionRequest = {
  readonly origin: string | null;
  readonly cookieHeader: string | null;
  readonly ip: string | null;
  readonly userAgent: string | null;
};

export function adminActionRequest(request: Request): AdminActionRequest {
  // The client address comes from `requestIdentity`, never from a header read here: that module
  // is this origin's ONE trust boundary for forwarding headers, and a second place that named
  // `x-vercel-forwarded-for` would be a second place to get it wrong.
  const identity = requestIdentity(request);
  return {
    origin: request.headers.get('origin'),
    cookieHeader: request.headers.get('cookie'),
    ip: identity.ip,
    userAgent: identity.userAgent,
  };
}

/**
 * `SEC-228`'s denial body. **To anyone who is not FULLY AUTHENTICATED there is exactly one of
 * these**, byte for byte, whichever gate refused: no session, hostile origin, revoked, idle,
 * expired, no passkey factor, setup incomplete, deactivated — one shape, one code, one message.
 *
 * A **fully authenticated** caller — Google AND passkey AND active AND setup complete — is the
 * owner, at her own console, and telling her *"tap your passkey"* or *"you are in the 24 h
 * recovery cool-down until 3pm"* discloses nothing to anybody else. She gets the actionable code
 * so the UI can prompt. **Nothing else is ever disclosed, to anyone.**
 */
export const OPAQUE_DENIAL_CODE = 'ADMIN_ACTION_DENIED';
export const OPAQUE_DENIAL_MESSAGE = 'This action is not available.';

export type AdminDenialBody =
  | { readonly error: typeof OPAQUE_DENIAL_CODE }
  | { readonly error: 'STEP_UP_REQUIRED' }
  | { readonly error: 'RECOVERY_COOLDOWN'; readonly until: string };

/**
 * One status for every denial, always. A different status code is an oracle (`SEC-236`), and
 * 403 rather than 404 because the caller reached an action on the admin origin with a cookie —
 * the "does this host exist" question was already answered by getting this far.
 */
export const ADMIN_DENIAL_STATUS = 403;

export class AdminActionDeniedError extends Error {
  public readonly code: string;
  public readonly status = ADMIN_DENIAL_STATUS;
  public readonly body: AdminDenialBody;

  public constructor(body: AdminDenialBody, message: string) {
    super(message);
    this.name = 'AdminActionDeniedError';
    this.code = body.error;
    this.body = body;
    Object.setPrototypeOf(this, AdminActionDeniedError.prototype);
  }
}

/**
 * The one opaque denial. Exported because an action's own OWNERSHIP check — "that session is not
 * yours" — must answer with the very same bytes as every other refusal (`SEC-228`); an action
 * that invented its own error would be a second, chattier denial shape.
 */
export function opaqueDenial(): AdminActionDeniedError {
  return new AdminActionDeniedError({ error: OPAQUE_DENIAL_CODE }, OPAQUE_DENIAL_MESSAGE);
}

/**
 * `SEC-237`'s reasoning, applied to the gate: an opaque denial must not be measurably faster
 * when it short-circuits at the cookie than when it ran three queries first. The floor is
 * applied ONLY to opaque denials — a fully-authenticated `STEP_UP_REQUIRED` already discloses
 * its reason in the body, so delaying Aarti's own passkey prompt would buy nothing and cost her
 * 400 ms every time.
 *
 * **IT IS A DEADLINE, NOT A DELAY**, and that distinction is the whole security property. The
 * floor is measured from the FIRST line of the gate — exactly as `genericAdminNotFound` measures
 * from the first line of a route handler — so "no cookie at all" (one counter increment) and "a
 * real session with no passkey factor" (three queries and a ledger write) resolve at the same
 * instant. Sleeping a flat 400 ms AFTER the work instead would leave the work's own duration
 * plainly visible, which is the oracle `SEC-228` forbids.
 */
export const ADMIN_DENIAL_FLOOR_MS = 400;

const HOUR_MS = 3_600_000;
const UNKNOWN_CLIENT = 'unknown';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Wait until `startedAt + floorMs`, or not at all if the work already took longer. */
async function sleepUntilFloor(startedAt: number, floorMs: number): Promise<void> {
  const remaining = floorMs - (Date.now() - startedAt);
  if (remaining > 0) await sleep(remaining);
}

export type AdminGuardDeps = {
  readonly now: () => Date;
  readonly adminOrigin: string;
  readonly stepUpTtlMinutes: number;
  /**
   * Set to 0 ONLY by AC-S1b's 10,000-denial volume spec, which cannot wait 400 ms ten thousand
   * times. A separate spec asserts the production default and that two different opaque denials
   * are indistinguishable in time.
   */
  readonly denialFloorMs: number;
  readonly recordFailedAdminLoginBurst: (key: string) => Promise<unknown>;
  readonly shouldWriteSessionDriftAlert: (sessionId: string) => Promise<boolean>;
  readonly denialAudit: AdminDenialAuditWriter;
  /**
   * The session read, injectable for one reason: **"a database that cannot answer is not
   * permission"** is a security property, and the only way to prove it is to hand the gate a
   * loader that throws. Same seam, same reasoning, as phase 30b's rate limiter, whose "both tiers
   * down ⇒ DENY" is an ordinary test case rather than an outage someone has to stage.
   */
  readonly loadSession: (
    rawToken: string | undefined,
    now: Date,
  ) => Promise<AdminSessionRecord | null>;
};

export type AssertAdminAction = (
  spec: AdminActionSpec,
  request: AdminActionRequest,
) => Promise<AdminContext>;

const sessions = createAdminSessionStore(consoleDatabase.db);
const admins = createAdminUserStore(consoleDatabase.db);

/**
 * FULLY AUTHENTICATED (`SEC-228`) — not a synonym for authenticated, and the difference decides
 * only what we TELL the caller. Google **and** passkey **and** an active row **and** setup
 * complete. Anything less gets the opaque denial.
 */
function isFullyAuthenticated(factors: AdminFactors, principal: AdminPrincipal): boolean {
  return (
    factors.google &&
    factors.passkey &&
    principal.isActive &&
    principal.passkeyCount >= 2 &&
    principal.recoveryCodesAcknowledged
  );
}

/**
 * Exported so its two DEFENSIVE branches can be proven directly. Both are unreachable through
 * the gate today — a fully-authenticated caller cannot be `INACTIVE_ADMIN`, `NO_PASSKEY_FACTOR`
 * or `SETUP_INCOMPLETE`, and the kernel always attaches `until` to a `RECOVERY_COOLDOWN` — and
 * "unreachable" is exactly the kind of claim that quietly stops being true. A spec pins the
 * answer either way: **disclose nothing.**
 */
export function denialBodyFor(
  code: AdminDenialCode,
  until: Date | undefined,
  fullyAuthenticated: boolean,
): AdminDenialBody {
  if (!fullyAuthenticated) return { error: OPAQUE_DENIAL_CODE };
  if (code === 'STEP_UP_REQUIRED') return { error: 'STEP_UP_REQUIRED' };
  if (code === 'RECOVERY_COOLDOWN' && until !== undefined) {
    return { error: 'RECOVERY_COOLDOWN', until: until.toISOString() };
  }
  // Every other denial code is unreachable for a fully-authenticated caller (an inactive admin
  // is not fully authenticated; nor is one without a passkey or with setup outstanding). If one
  // ever became reachable, the SAFE answer is to disclose nothing.
  return { error: OPAQUE_DENIAL_CODE };
}

export function createAdminGuard(overrides: Partial<AdminGuardDeps> = {}): AssertAdminAction {
  const deps: AdminGuardDeps = {
    now: () => new Date(),
    adminOrigin: env.ADMIN_ORIGIN,
    stepUpTtlMinutes: env.ADMIN_STEPUP_TTL_MINUTES,
    denialFloorMs: ADMIN_DENIAL_FLOOR_MS,
    recordFailedAdminLoginBurst,
    shouldWriteSessionDriftAlert,
    denialAudit: adminDenialAudit,
    loadSession: loadAdminSession,
    ...overrides,
  };

  /**
   * The UNAUTHENTICATED path (`SEC-228`, AC-S1): **no `AuditLog` row, no row in any table.** A
   * stranger with a known action id must not be able to make us write to an append-only,
   * never-pruned ledger. A counter is not a ledger: it is bounded and prunable, and an
   * unauthenticated flood is traffic, not history.
   */
  async function denyUnauthenticated(ip: string | null, startedAt: number): Promise<never> {
    await deps.recordFailedAdminLoginBurst(ip ?? UNKNOWN_CLIENT);
    await sleepUntilFloor(startedAt, deps.denialFloorMs);
    throw opaqueDenial();
  }

  return async function assertAdminAction(
    spec: AdminActionSpec,
    request: AdminActionRequest,
  ): Promise<AdminContext> {
    // Captured on the FIRST line, so the denial floor covers the whole call. See the note on
    // `ADMIN_DENIAL_FLOOR_MS`: a floor measured from the END of the work would tell an attacker
    // exactly how long the work took, which is precisely what distinguishes the paths.
    const startedAt = Date.now();

    // ---- 1. CSRF defence 1 (AC-S7): the Origin, BEFORE the cookie is read. -------------------
    // Absent counts as hostile. A same-origin form post from our own console always carries one;
    // anything that does not is either a cross-origin page or a hand-rolled client, and neither
    // is something an admin mutation should serve.
    if (request.origin === null || request.origin !== deps.adminOrigin) {
      return denyUnauthenticated(request.ip, startedAt);
    }

    // ---- 2. The cookie, and the row it names. -------------------------------------------------
    const rawToken = readAdminSessionCookie(request.cookieHeader);
    const now = deps.now();
    // A database that cannot answer is not permission. `SEC-238`'s posture, on this path too.
    const record = await deps.loadSession(rawToken, now).catch(() => null);
    if (record === null) return denyUnauthenticated(request.ip, startedAt);

    // From here on the caller is AUTHENTICATED: the row exists, is unrevoked and is unexpired.
    // Every denial below writes exactly one (deduplicated) `AuditLog` row.
    const incoming = {
      ip: request.ip ?? UNKNOWN_CLIENT,
      userAgent: request.userAgent ?? UNKNOWN_CLIENT,
    };
    const factors = await applyDrift(record, incoming);

    // ---- 3. The principal, FROM THE DATABASE. -------------------------------------------------
    const principal = await loadPrincipal(record.adminUserId, factors);
    if (principal === null) return denyUnauthenticated(request.ip, startedAt);

    // ---- 4. The kernel. It is pure; it takes the clock and the TTL as parameters. -------------
    const decision = evaluateAdminAction(principal, spec, deps.stepUpTtlMinutes, now);

    if (!decision.allowed) {
      await deps.denialAudit.writeAdminActionDenied({
        adminUserId: record.adminUserId,
        deniedAction: spec.name,
        code: decision.code,
        at: now,
        ip: request.ip,
        userAgent: request.userAgent,
      });

      const fully = isFullyAuthenticated(factors, principal);
      const body = denialBodyFor(decision.code, decision.until, fully);
      if (body.error === OPAQUE_DENIAL_CODE) await sleepUntilFloor(startedAt, deps.denialFloorMs);
      throw new AdminActionDeniedError(body, OPAQUE_DENIAL_MESSAGE);
    }

    // ---- 5. ALLOW. The touch is the last thing that happens, and only on an allow. ------------
    await touchAdminSession(record.sessionId, now);

    return {
      adminUserId: record.adminUserId,
      sessionId: record.sessionId,
      role: principal.role,
      ip: request.ip,
      userAgent: request.userAgent,
      mode: 'CONSOLE',
      factors,
      subjectType: 'ADMIN',
    };
  };

  /**
   * `SEC-232` (SHOULD, `[ASSUMPTION]`), §2.1's exact rule. **Both** the IP and the user-agent
   * changed on a live session ⇒ **do not revoke** (she switched wifi to 4G on a train, and
   * locking her out is the worse bug); clear `factors.stepUpAt` so a fresh assertion is required
   * before anything guarded; update the stored `ip`/`userAgent`; and write ONE
   * `AlertEvent(NEW_DEVICE_SIGNIN)`, rate-limited to one per session per hour. One of the two
   * changing does nothing at all.
   */
  async function applyDrift(
    record: AdminSessionRecord,
    incoming: { ip: string; userAgent: string },
  ): Promise<AdminFactors> {
    // ZOD AT THE BOUNDARY. `evaluateAdminAction` trusts `passkey` and `stepUpAt` completely and
    // validates neither's shape, so a malformed or forged `factorsJson` is refused here, before
    // the gate ever sees it — it becomes DENIED_FACTORS, which allows only the bootstrap names.
    const factors = parseAdminFactors(record.factorsJson);

    if (!sessionHasDrifted({ ip: record.ip, userAgent: record.userAgent }, incoming)) {
      return factors;
    }

    const drifted = withoutStepUp(factors);
    await sessions.update(record.sessionId, {
      factorsJson: drifted,
      ip: incoming.ip,
      userAgent: incoming.userAgent,
    });

    if (await deps.shouldWriteSessionDriftAlert(record.sessionId)) {
      await adminAlerts.writeNewDeviceSignIn({
        adminUserId: record.adminUserId,
        sessionId: record.sessionId,
        reason: 'SESSION_DRIFT',
      });
    }

    return drifted;
  }

  /**
   * The `AdminPrincipal`, built from ONE database read and nothing else — never from the cookie,
   * never from the payload (§2.3). `recoveryCooldownUntil` is a PROJECTION,
   * `max(AdminRecoveryCode.usedAt) + 24 h`, recomputed every call: there is no stored flag,
   * because a flag is a second source of truth that can be wrong.
   */
  async function loadPrincipal(
    adminUserId: string,
    factors: AdminFactors,
  ): Promise<AdminPrincipal | null> {
    const record = await admins.findPrincipalById(adminUserId);
    if (record === null) return null;

    return {
      adminUserId,
      role: record.role,
      isActive: record.isActive,
      factors,
      passkeyCount: record.passkeyCount,
      recoveryCodesAcknowledged: record.recoveryCodesAcknowledged,
      recoveryCooldownUntil:
        record.recoveryCodeLastUsedAt === null
          ? null
          : new Date(record.recoveryCodeLastUsedAt.getTime() + RECOVERY_COOLDOWN_HOURS * HOUR_MS),
    };
  }
}

/** The gate, bound to the console's env and its one pool. This is what actions call. */
export const assertAdminAction: AssertAdminAction = createAdminGuard();
