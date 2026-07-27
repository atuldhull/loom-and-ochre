import { softDeleteMedia } from '../../../../../actions/media';
import { adminActionRequest } from '../../../../../actions/_guard';
import { ceremonyMethodNotFound } from '../../../../../server/action-route';
import { genericAdminNotFound } from '../../../../../server/not-found-response';
import { adminSecurityHeaders } from '../../../../../server/security-headers';

/**
 * `POST /api/admin/media/delete` → the EXISTING `media.softDelete` action (phase 35e §2.2), which is
 * GUARDED (`media.delete`, step-up class `DELETION`). NOT a new action. The kernel enforces the
 * fresh passkey step-up and the reason; a forged `steppedUp` in the payload changes nothing. This
 * route decides nothing — `NOT_PERMITTED` / `STEP_UP_REQUIRED` come straight from the action, and a
 * plain denial is the generic 404 (SEC-236). It is a SOFT delete (DM-04); nothing is hard-deleted.
 */
export const dynamic = 'force-dynamic';

const PATHNAME = '/api/admin/media/delete';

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

  const result = await softDeleteMedia(body, adminActionRequest(request)).catch(() => null);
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
