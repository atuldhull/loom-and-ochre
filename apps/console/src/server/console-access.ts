import 'server-only';

import { parseAdminFactors, type AdminFactors, type AdminRole } from '@repo/core/authz';
import { deriveMode, type ActorMode } from '@repo/core/access';
import { createAdminSessionStore } from '@repo/db/repositories/admin-session';
import { createAdminUserStore } from '@repo/db/repositories/admin-user';

import { consoleLandingFor, SETUP_PATH, CONSOLE_ROOT_PATH } from './console-landing';
import { consoleDatabase } from './database';
import { resolveAdminSession } from './session';

/**
 * console-access — THE READ GATE for the `(console)` route group (phase 34a §2.1; SEC-226 /
 * CVE-2025-29927, SEC-236, ADM-121, SM-03).
 *
 * **This is the door the whole Console hangs off, and it is DEFAULT DENY.** It re-derives the
 * session server-side on every request, decides where a signed-in owner belongs, and derives her
 * mode — and every ambiguous or failed branch resolves to "not found" or "forbidden", never to a
 * render. It reuses the REAL phase-30/31/32 helpers (`resolveAdminSession`, `consoleLandingFor`,
 * `deriveMode`); it does not build a parallel gate.
 *
 * **SEC-236 — the no-session case must not confirm the Console exists.** Phase 30's `/` route
 * handler answered a no-session caller with a byte-identical frozen 404 so that "no session" and
 * "no such page" were indistinguishable. A React layout cannot return a byte-identical `Response`,
 * so the intent is preserved rather than the bytes: `kind: 'not-found'` makes the layout call
 * Next `notFound()`, which renders the deliberately generic console `not-found.tsx` — **never a
 * redirect to `/signin`, which would be a working oracle for "the Console is here".** The residual
 * nuance (a rendered page is not byte-identical to the frozen `Response`, and its timing is not
 * floored) is the known, accepted cost of moving `/` from a route handler to a real shell.
 *
 * **The order is the security property.** cookie → session (fail closed) → landing (setup wall) →
 * factors + role FROM THE DATABASE → `deriveMode` → the Console mode check. Hiding a nav item is a
 * courtesy (ADM-121); THIS is the gate, and every guarded mutation re-checks the capability matrix
 * again inside its own action (`assertAdminAction`, `can()`), so nothing here authorises a write.
 */

/**
 * The modes that may READ the Console. `OWNER_CONSOLE` is the owner at her own console; the three
 * `STAFF_*` modes are dormant at launch (canon §13.7) but are admitted here so that switching one
 * on in year two is configuration, not a rewrite. `VISITOR`, `GUEST`, `CUSTOMER` — and
 * `OWNER_STUDIO`, which is the Studio surface, not the Console — cannot read it.
 *
 * A Google-only admin session (no passkey factor) derives `VISITOR` (`deriveMode`, D5: "no passkey
 * ⇒ no owner mode"), so it lands here as `forbidden` — authenticated, but not admitted.
 */
const CONSOLE_MODES: ReadonlySet<ActorMode> = new Set<ActorMode>([
  'OWNER_CONSOLE',
  'STAFF_EDITOR',
  'STAFF_FULFILMENT',
  'STAFF_SUPPORT',
]);

/** Everything the shell needs from a successful gate — nothing the shell does not read. */
export type ConsolePrincipal = {
  readonly adminUserId: string;
  readonly sessionId: string;
  readonly mode: ActorMode;
  readonly role: AdminRole;
  /** For the header's step-up line (`factorsJson.stepUpAt`) and nothing else — display only. */
  readonly factors: AdminFactors;
  /** `AdminUser.displayName` — "Signed in as {name}". `null` when the profile row is unreadable. */
  readonly displayName: string | null;
};

/**
 * The gate's verdict. `not-found` → Next `notFound()` (SEC-236, no oracle, no `/signin` redirect);
 * `setup` → redirect to `/setup` (the ADM-021 wall, a courtesy — the refusal is server-side);
 * `forbidden` → the `/403` page (signed in, not admitted); `ok` → render the shell.
 */
export type ConsoleAccess =
  | { readonly kind: 'not-found' }
  | { readonly kind: 'setup'; readonly path: string }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'ok'; readonly principal: ConsolePrincipal };

/**
 * The reads the gate depends on, injectable so the route-level authz test can drive it with the
 * client stubbed hostile (AC-6) — a loader that throws, a customer session, a forged factor set —
 * and prove the gate fails closed WITHOUT a database. Production binds the real helpers below.
 */
export type ConsoleAccessDeps = {
  readonly resolveSession: (
    rawToken: string | undefined,
  ) => Promise<{ readonly sessionId: string; readonly adminUserId: string } | null>;
  readonly landingFor: (adminUserId: string) => Promise<string | null>;
  readonly loadFactors: (sessionId: string) => Promise<AdminFactors | null>;
  readonly loadRole: (adminUserId: string) => Promise<AdminRole | null>;
  readonly loadDisplayName: (adminUserId: string) => Promise<string | null>;
};

const NOT_FOUND: ConsoleAccess = { kind: 'not-found' };
const FORBIDDEN: ConsoleAccess = { kind: 'forbidden' };

/**
 * Decide what a caller carrying `rawToken` may see. Pure orchestration over `deps`, so the same
 * function the layout runs is the function the test drives.
 */
export async function resolveConsoleAccess(
  rawToken: string | undefined,
  deps: ConsoleAccessDeps,
): Promise<ConsoleAccess> {
  // 1. The session, server-side. Fail CLOSED: a database that cannot answer is not permission,
  //    and — SEC-236 — it must look exactly like "no session", never like an error page.
  const session = await deps.resolveSession(rawToken).catch(() => null);
  if (session === null) return NOT_FOUND;

  // 2. The setup wall (ADM-021). `null` = no active principal behind the id ⇒ same as no session.
  //    `SETUP_PATH` ⇒ send her to finish setup. `'/'` ⇒ setup is complete; carry on.
  const landing = await deps.landingFor(session.adminUserId).catch(() => null);
  if (landing === null) return NOT_FOUND;
  if (landing === SETUP_PATH) return { kind: 'setup', path: SETUP_PATH };
  // Anything other than the Console root is not a landing this gate understands — deny.
  if (landing !== CONSOLE_ROOT_PATH) return NOT_FOUND;

  // 3. The factors and the role, FROM THE DATABASE — never from the cookie, never from a payload.
  const factors = await deps.loadFactors(session.sessionId).catch(() => null);
  if (factors === null) return FORBIDDEN;
  const role = await deps.loadRole(session.adminUserId).catch(() => null);
  if (role === null) return NOT_FOUND;

  // 4. The mode, DERIVED (FR-MODE-002). Origin is a fact — this code only ever runs on the admin
  //    origin — and the subject type is a fact too: `resolveAdminSession` resolves ADMIN sessions
  //    only. A missing passkey factor makes this `VISITOR`, which the check below refuses.
  const mode = deriveMode({
    origin: 'ADMIN',
    session: { subjectType: 'ADMIN', role },
    factors: { google: factors.google, passkey: factors.passkey },
  });

  // 5. The capability check. Default deny: a mode not in `CONSOLE_MODES` is refused. The per-action
  //    capability matrix (`can()`) is the MUTATION gate and re-runs in every action (ADM-121).
  if (!CONSOLE_MODES.has(mode)) return FORBIDDEN;

  const displayName = await deps.loadDisplayName(session.adminUserId).catch(() => null);
  return {
    kind: 'ok',
    principal: {
      adminUserId: session.adminUserId,
      sessionId: session.sessionId,
      mode,
      role,
      factors,
      displayName,
    },
  };
}

// ── Production wiring. The one place the gate is bound to the console's pool and the real helpers.

const sessions = createAdminSessionStore(consoleDatabase.db);
const admins = createAdminUserStore(consoleDatabase.db);

/** The real reads, bound once to the console's env and its single connection pool. */
export const consoleAccessDeps: ConsoleAccessDeps = {
  resolveSession: (rawToken) => resolveAdminSession(rawToken),
  landingFor: (adminUserId) => consoleLandingFor(adminUserId),
  loadFactors: async (sessionId) => {
    const record = await sessions.findById(sessionId);
    return record === null ? null : parseAdminFactors(record.factorsJson);
  },
  loadRole: async (adminUserId) => {
    const principal = await admins.findPrincipalById(adminUserId);
    return principal === null ? null : principal.role;
  },
  loadDisplayName: async (adminUserId) => {
    const profile = await admins.findProfileById(adminUserId);
    return profile === null ? null : profile.displayName;
  },
};

/** What the layout calls: the gate, bound to production reads. */
export function consoleAccess(rawToken: string | undefined): Promise<ConsoleAccess> {
  return resolveConsoleAccess(rawToken, consoleAccessDeps);
}
