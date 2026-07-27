import 'server-only';

import type { AdminActionSpec } from '@repo/core/authz';
import { createAdminSessionStore } from '@repo/db/repositories/admin-session';

import {
  createAdminSessionAuditWriter,
  SESSION_REVOKE_ACTION,
  SESSION_REVOKE_ALL_ACTION,
  SESSION_SIGN_OUT_ACTION,
} from '../server/audit';
import { consoleDatabase } from '../server/database';
import { adminSessionClearCookieHeader } from '../server/session';

import {
  assertAdminAction as defaultAssertAdminAction,
  opaqueDenial,
  type AdminActionRequest,
  type AssertAdminAction,
} from './_guard';

/**
 * The three session actions (phase 31b §2.4; `SEC-230`, `FR-ADMIN-031`).
 *
 * **There is NO UI for these yet** — 31d builds `/settings/security`. They exist now because the
 * gate is worth nothing until something real goes through it, and because "sign out everywhere"
 * is the lever that turns a dropped phone into an inconvenience instead of a business loss.
 *
 * THE THREE RULES, and every one of them is checked by a spec:
 *
 * 1. **Every one goes through `assertAdminAction`.** Nothing skips it — the gate is what
 *    *decides* that `session.signOut` is a `BOOTSTRAP_ALLOWED` name, so an action that decided
 *    for itself would be a second authorisation matrix.
 * 2. **One `AuditLog` row, IN THE SAME TRANSACTION** as the revocation (DM-05, canon §6 rule 8).
 *    If the audit write fails, the mutation fails — the revocation rolls back with it.
 * 3. **`session.revoke` may only revoke a session belonging to the CALLING `adminUserId`**, and
 *    that is checked server-side, against the database, after the gate. Ownership is not a
 *    capability; it is a fact about a row.
 *
 * There is no `mutation()` wrapper here on purpose: phase 32 builds one on top of the gate.
 */

/**
 * The specs. They are NOT in `ADMIN_ACTION_REGISTRY` — that stays `{}` until phase 32 (§2.2) —
 * but they are the same `AdminActionSpec` shape the registry will hold, so registering them
 * later is a move, not a rewrite.
 *
 * None of the three carries a `guarded` class. Signing out of a device is the SAFE direction:
 * demanding a fresh passkey assertion before you can kill a stolen session is exactly backwards,
 * and `session.signOut` is in `BOOTSTRAP_ALLOWED` for the same reason — a half-authenticated
 * session must always be able to end itself.
 */
export const SESSION_REVOKE_SPEC: AdminActionSpec = {
  name: SESSION_REVOKE_ACTION,
  mutating: true,
};
export const SESSION_REVOKE_ALL_SPEC: AdminActionSpec = {
  name: SESSION_REVOKE_ALL_ACTION,
  mutating: true,
};
export const SESSION_SIGN_OUT_SPEC: AdminActionSpec = {
  name: SESSION_SIGN_OUT_ACTION,
  mutating: true,
};

/**
 * The seams a spec replaces: the gate (so a hostile client can be simulated) and the audit
 * writer (so "force the audit write to fail ⇒ the mutation rolls back" is a test case rather
 * than an outage someone has to stage). Production uses the real ones.
 */
export type AdminSessionActionDeps = {
  readonly assertAdminAction: AssertAdminAction;
  readonly auditWriter: typeof createAdminSessionAuditWriter;
  readonly now: () => Date;
};

const DEFAULT_DEPS: AdminSessionActionDeps = {
  assertAdminAction: defaultAssertAdminAction,
  auditWriter: createAdminSessionAuditWriter,
  now: () => new Date(),
};

export type SessionSignOutResult = {
  /** The already-expired `__Host-admin_session` cookie the caller must return to the browser. */
  readonly clearCookieHeader: string;
};

export function createAdminSessionActions(overrides: Partial<AdminSessionActionDeps> = {}) {
  const deps: AdminSessionActionDeps = { ...DEFAULT_DEPS, ...overrides };

  return {
    /**
     * `session.revoke(sessionId)` — kill ONE device from the list (`SEC-230`, `FR-ADMIN-031`).
     *
     * Revocation is `revokedAt` on the row, never a delete: a revoked session is evidence, and
     * `revokedAt` is the first clock `loadAdminSession` reads, so the cookie is dead on the very
     * NEXT request rather than whenever the browser gets round to expiring it.
     */
    async revoke(sessionId: string, request: AdminActionRequest): Promise<void> {
      const context = await deps.assertAdminAction(SESSION_REVOKE_SPEC, request);
      const at = deps.now();

      await consoleDatabase.db.transaction(async (tx) => {
        const store = createAdminSessionStore(tx);

        // OWNERSHIP, server-side, against the database (`_context.md` §6 rule 3). `listLive`
        // is scoped to this admin, so a session id belonging to somebody else simply is not in
        // it — and the answer is the same opaque nothing either way.
        const owned = await store.listLive(context.adminUserId, at);
        if (!owned.some((row) => row.sessionId === sessionId)) {
          throw opaqueDenial();
        }

        await store.revoke(sessionId, at);
        await deps.auditWriter(tx).writeSessionRevocation({
          action: SESSION_REVOKE_ACTION,
          adminUserId: context.adminUserId,
          entityType: 'Session',
          entityId: sessionId,
          at,
          ip: context.ip,
          userAgent: context.userAgent,
        });
      });
    },

    /**
     * `session.revokeAll` — **"Sign out everywhere"** (`FR-ADMIN-031`). It revokes the caller's
     * own session too, deliberately: the stolen thing may be the laptop, and "everywhere" that
     * quietly excluded the device you are holding would be a lie on a security screen.
     */
    async revokeAll(request: AdminActionRequest): Promise<void> {
      const context = await deps.assertAdminAction(SESSION_REVOKE_ALL_SPEC, request);
      const at = deps.now();

      await consoleDatabase.db.transaction(async (tx) => {
        await createAdminSessionStore(tx).revokeAllForAdmin(context.adminUserId, at);
        await deps.auditWriter(tx).writeSessionRevocation({
          action: SESSION_REVOKE_ALL_ACTION,
          adminUserId: context.adminUserId,
          // Every session at once is a fact about the ADMIN, not about any one row.
          entityType: 'AdminUser',
          entityId: context.adminUserId,
          at,
          ip: context.ip,
          userAgent: context.userAgent,
        });
      });
    },

    /**
     * `session.signOut` — revoke the caller's OWN row and clear the cookie. The row is revoked
     * FIRST and the cookie cleared second: if the browser ignores the `Set-Cookie`, the
     * credential is already dead server-side, which is the only place it counts.
     */
    async signOut(request: AdminActionRequest): Promise<SessionSignOutResult> {
      const context = await deps.assertAdminAction(SESSION_SIGN_OUT_SPEC, request);
      const at = deps.now();

      await consoleDatabase.db.transaction(async (tx) => {
        await createAdminSessionStore(tx).revoke(context.sessionId, at);
        await deps.auditWriter(tx).writeSessionRevocation({
          action: SESSION_SIGN_OUT_ACTION,
          adminUserId: context.adminUserId,
          entityType: 'Session',
          entityId: context.sessionId,
          at,
          ip: context.ip,
          userAgent: context.userAgent,
        });
      });

      return { clearCookieHeader: adminSessionClearCookieHeader() };
    },
  };
}

/** The actions, bound to the real gate and the real ledger. */
export const adminSessionActions = createAdminSessionActions();
