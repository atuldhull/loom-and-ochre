import { updateStudioProfile } from '../../../../actions/studio-profile';
import { adminActionRequest } from '../../../../actions/_guard';
import { ceremonyMethodNotFound } from '../../../../server/action-route';
import { genericAdminNotFound } from '../../../../server/not-found-response';
import { adminSecurityHeaders } from '../../../../server/security-headers';

/**
 * `POST /api/admin/studio-profile` → the EXISTING `studioProfile.update` action (phase 34f;
 * guarded, versioned, writes the changed identity `Setting` rows + ONE `AuditLog` row).
 *
 * **NOT a new server action** — the same thin-route pattern `/api/admin/product/update` and the
 * 34d harness use. All authorisation lives inside the action's own gate (`defineAction` →
 * `assertAdminAction`): it re-reads the session server-side, checks `settings.write`, demands the
 * fresh `SETTINGS` step-up and the reason, checks the aggregate `expectedVersion`, and refuses a
 * forged payload BEFORE any write (SM-03). This route decides nothing.
 *
 * The action's `{ ok, entity, auditId }` / `STALE_VERSION` envelope is returned verbatim at 200 so
 * `<ConsoleForm>` drives the no-autosave / conflict flow. The opaque `NOT_PERMITTED` becomes the
 * generic 404, leaking nothing about which gate refused (SEC-236).
 */
export const dynamic = 'force-dynamic';

const PATHNAME = '/api/admin/studio-profile';

function jsonHeaders(): Record<string, string> {
  return {
    ...adminSecurityHeaders({ pathname: PATHNAME, nonce: null }),
    'content-type': 'application/json; charset=utf-8',
  };
}

export async function POST(request: Request): Promise<Response> {
  const startedAt = Date.now();

  const body: unknown = await request.json().catch(() => null);
  if (body === null || typeof body !== 'object') return genericAdminNotFound(startedAt);

  // The action's OWN strict Zod schema validates every field; a forged extra key is rejected there.
  const result = await updateStudioProfile(body, adminActionRequest(request)).catch(() => null);
  if (result === null || (!result.ok && result.code === 'NOT_PERMITTED')) {
    return genericAdminNotFound(startedAt);
  }

  return new Response(JSON.stringify(result), { status: 200, headers: jsonHeaders() });
}

export const GET = ceremonyMethodNotFound;
export const HEAD = ceremonyMethodNotFound;
export const PUT = ceremonyMethodNotFound;
export const PATCH = ceremonyMethodNotFound;
export const DELETE = ceremonyMethodNotFound;
