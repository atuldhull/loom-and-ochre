import { enqueueMediaUpload } from '../../../../../actions/media';
import { adminActionRequest } from '../../../../../actions/_guard';
import { ceremonyMethodNotFound } from '../../../../../server/action-route';
import { genericAdminNotFound } from '../../../../../server/not-found-response';
import { adminSecurityHeaders } from '../../../../../server/security-headers';

/**
 * `POST /api/admin/media/enqueue` → the EXISTING `mediaUpload.enqueue` action (phase 35e §2.3).
 *
 * **This is NOT a new server action** (35h invents none — that would leave the phase). It is the
 * resumable upload queue's thin way in to the staging action, the SAME transport pattern
 * `/api/admin/product/*` (35f/35g) use: parse the body, call the action, return its `{ ok, … }`
 * envelope verbatim, and turn the opaque `NOT_PERMITTED` into the generic 404 (SEC-236). All
 * authorisation — `media.write`, default deny, ownership re-derived — lives INSIDE the action; this
 * route decides nothing. `enqueue` is idempotent on `(productId, clientQueueId)`, so a reload replay
 * returns the existing row rather than inserting a second one.
 */
export const dynamic = 'force-dynamic';

const PATHNAME = '/api/admin/media/enqueue';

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

  const result = await enqueueMediaUpload(body, adminActionRequest(request)).catch(() => null);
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
