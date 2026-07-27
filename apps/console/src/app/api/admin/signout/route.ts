import { adminSessionActions } from '../../../../actions/admin-session';
import { adminActionRequest } from '../../../../actions/_guard';
import { ADMIN_SIGNOUT_PATH } from '../../../../server/locked-console-response';
import { genericAdminNotFound } from '../../../../server/not-found-response';
import { adminSecurityHeaders } from '../../../../server/security-headers';

/**
 * `POST /api/admin/signout` (phase 30d §2.3, rewired by phase 31b §2.4) — the only mutation on
 * this origin in this build, and the only thing a `factors.passkey === false` session may do
 * besides read the locked room (`SEC-ADM-05`, `BOOTSTRAP_ALLOWED`).
 *
 * **This handler no longer revokes anything itself.** It calls `session.signOut`, which goes
 * through `assertAdminAction` like everything else and writes its `AuditLog` row in the same
 * transaction as the revocation. Phase 30d deliberately wrote no row, because the action
 * vocabulary did not exist yet; it does now, and canon §6 rule 8 does not exempt sign-out. A
 * revocation path round the side of the gate would be exactly the second write path D4 forbids.
 *
 * `SEC-226`: the check happens in the action, every call — never in middleware. Sign-out is **not
 * an oracle either**: a POST with no valid session, or with a hostile `Origin`, gets the same
 * generic 404 as a POST to a path that does not exist, so an attacker cannot use it to discover
 * that this endpoint is real.
 */
export const dynamic = 'force-dynamic';

/** POST → a redirect, so 303: the browser must follow it with GET, never re-POST. */
const SEE_OTHER = 303;

export async function POST(request: Request): Promise<Response> {
  const startedAt = Date.now();

  // Fail CLOSED, exactly as `/` does: a denial, a hostile origin and an unreachable database all
  // become the one generic 404 — never a second response shape, which would itself be the oracle
  // `SEC-236` forbids.
  const result = await adminSessionActions.signOut(adminActionRequest(request)).catch(() => null);
  if (result === null) return genericAdminNotFound(startedAt);

  return new Response(null, {
    status: SEE_OTHER,
    headers: {
      ...adminSecurityHeaders({ pathname: ADMIN_SIGNOUT_PATH, nonce: null }),
      location: '/signin',
      'set-cookie': result.clearCookieHeader,
    },
  });
}

export async function GET(): Promise<Response> {
  const startedAt = Date.now();
  return genericAdminNotFound(startedAt);
}

export async function HEAD(): Promise<Response> {
  const startedAt = Date.now();
  return genericAdminNotFound(startedAt);
}

export async function PUT(): Promise<Response> {
  const startedAt = Date.now();
  return genericAdminNotFound(startedAt);
}

export async function PATCH(): Promise<Response> {
  const startedAt = Date.now();
  return genericAdminNotFound(startedAt);
}

export async function DELETE(): Promise<Response> {
  const startedAt = Date.now();
  return genericAdminNotFound(startedAt);
}
