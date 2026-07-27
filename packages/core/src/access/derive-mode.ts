import type { AdminRole } from '../authz/factors';
import type { ActorMode } from './modes';

/**
 * core/access/derive-mode — **the only derivation of an actor mode in this codebase**
 * (`FR-MODE-002`, PRD §24.1.1). Nothing else may compute one; everything imports this.
 *
 * PURE. A mode is *not* a value in a cookie, a claim in a token, a prop in the RSC payload or a
 * field the client can send — it is computed on the server, on every request, from three inputs
 * the client cannot influence: the ORIGIN that served the request, the server-side `Session` row,
 * and `Session.factorsJson`.
 *
 * **System state is NOT an input here** (`FR-MODE-003`). It composes later, at `can()`, as an
 * intersection where deny wins. A mode that already knew about MAINTENANCE could not be
 * intersected with it.
 *
 * `AdminRole` is imported as a TYPE from `core/authz/factors` rather than re-declared, because a
 * second hand-maintained copy of a closed vocabulary is how a fourth role ends up legal in one
 * file and unknown in the other (the reasoning `guarded-actions.ts` already wrote down). It is a
 * `import type`, erased at compile time: no `core/authz` runtime code is pulled in here, and
 * nothing in this file calls `evaluateAdminAction` — that gate answers a different question and
 * runs before this one (phase 32a §1).
 */

/** Which deployment served the request (canon §7.16 — two Vercel projects, two cookie jars). */
export type Origin = 'PUBLIC' | 'ADMIN';

/**
 * Which owner front-end is rendering. **Phase 44 (`derive-surface.ts`) computes this;** 32a only
 * leaves the seam and defaults to the Console, because D4 builds the Console first and Studio
 * Mode is entered explicitly (`FLOW-403`), never by default.
 */
export type Surface = 'CONSOLE' | 'STUDIO';

/**
 * The parts of the server-side `Session` row (canon §8.2 #25) that decide a mode.
 *
 * `subjectType` is the load-bearing field, not the presence of a cookie — see E-6.
 */
export type AccessSession = {
  readonly subjectType: 'CUSTOMER' | 'ADMIN';
  /** `AdminUser.role` for an admin session; `null` for a customer's. */
  readonly role: AdminRole | null;
};

/** `Session.factorsJson`, reduced to the two booleans a mode derivation may look at. */
export type AccessFactors = {
  /** The OIDC assertion was verified server-side. */
  readonly google: boolean;
  /** A WebAuthn assertion was verified server-side. */
  readonly passkey: boolean;
};

export type DeriveModeInput = {
  readonly origin: Origin;
  /** The row, already looked up by the hashed cookie value. `null` = no session. */
  readonly session: AccessSession | null;
  /** `null` when there is no session to carry factors. */
  readonly factors: AccessFactors | null;
  /** An opaque cart token is present (canon §13.2 — a cart is not a privilege, it is a mode). */
  readonly hasCart?: boolean;
  /** Phase 44's seam. Absent means the Console. */
  readonly surface?: Surface;
};

/**
 * Derive the caller's actor mode. **Default deny in every ambiguous case: the answer is
 * `VISITOR`,** which holds no capability at all (see `./capabilities`).
 */
export function deriveMode(input: DeriveModeInput): ActorMode {
  if (input.origin === 'ADMIN') {
    return deriveOnAdminOrigin(input);
  }

  return deriveOnPublicOrigin(input);
}

/**
 * The admin origin. All four D5 gates must already have been passed and RECORDED on the row:
 * Google OIDC + allowlist + an active `AdminUser` + a verified WebAuthn passkey (`FLOW-402`).
 * Anything short of that is a `VISITOR`, and the admin origin answers a `VISITOR` with its
 * frozen 404 (`SEC-204`) — never "access denied", never a redirect.
 */
function deriveOnAdminOrigin(input: DeriveModeInput): ActorMode {
  if (input.session === null) {
    return 'VISITOR';
  }

  // E-6: **a customer session replayed against the admin origin derives `VISITOR`.** The check is
  // on `subjectType` — a different subject type, on a different origin, with a different
  // credential (canon §8.2 #25/#33) — and NOT on "is there a session", which is the whole point:
  // "there is a cookie, therefore there is an admin" is the bug this line exists to prevent.
  if (input.session.subjectType !== 'ADMIN') {
    return 'VISITOR';
  }

  // No passkey factor ⇒ no owner mode. D5: "No passkey ⇒ no session. There is no password. There
  // is no SMS fallback." A half-authenticated (Google-only) session is not a lesser owner; it is
  // a VISITOR as far as capabilities are concerned. What such a session may still DO — the six
  // bootstrap ceremonies that lead to a passkey — is `core/authz`'s question, not this one.
  if (input.factors === null || !input.factors.google || !input.factors.passkey) {
    return 'VISITOR';
  }

  const role = input.session.role;

  if (role === 'OWNER') {
    // `FR-MODE-006`: entering Studio grants no new privilege. It changes which front-end renders,
    // and the capability check re-runs on the same actions (SM-01).
    return input.surface === 'STUDIO' ? 'OWNER_STUDIO' : 'OWNER_CONSOLE';
  }

  // E-9: **staff never get Studio Mode** (canon §13.7). A staff role opening a `/studio/*` URL
  // derives its staff mode, not `OWNER_STUDIO`, so the surface is deliberately not consulted.
  if (role === 'STAFF_EDITOR') {
    return 'STAFF_EDITOR';
  }

  if (role === 'STAFF_FULFILMENT') {
    return 'STAFF_FULFILMENT';
  }

  if (role === 'STAFF_SUPPORT') {
    return 'STAFF_SUPPORT';
  }

  // An admin session with no role (`role === null`) is malformed. Default deny.
  return 'VISITOR';
}

/**
 * The public origin. `www.` knows nothing about admins and must not try to (`SEC-203`: the
 * storefront HTML for a signed-in owner is byte-identical to a Visitor's).
 */
function deriveOnPublicOrigin(input: DeriveModeInput): ActorMode {
  // E-1 / E-2: an admin session grants NOTHING on the public origin — she is a Visitor there, and
  // she buys "as a person" in her own `GUEST` or `CUSTOMER` session. An admin row is therefore
  // ignored entirely here rather than being mapped to some lesser mode.
  if (input.session !== null && input.session.subjectType === 'CUSTOMER') {
    return 'CUSTOMER';
  }

  // `FLOW-400`: first Add-to-cart promotes a Visitor to a Guest. A cart is not a privilege.
  if (input.hasCart === true) {
    return 'GUEST';
  }

  return 'VISITOR';
}
