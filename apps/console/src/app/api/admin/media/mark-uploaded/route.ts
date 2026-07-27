import { markMediaUploadUploadedAction } from '../../../../../actions/media';
import { adminActionRequest } from '../../../../../actions/_guard';
import { ceremonyMethodNotFound } from '../../../../../server/action-route';
import { genericAdminNotFound } from '../../../../../server/not-found-response';
import { adminSecurityHeaders } from '../../../../../server/security-headers';

/**
 * `POST /api/admin/media/mark-uploaded` → the EXISTING `mediaUpload.markUploaded` action (phase 35e
 * §2.3). NOT a new action — the thin queue transport only. The action re-derives ownership and
 * locates the row by the FULL `(productId, clientQueueId)` key, so a valid `clientQueueId` under
 * another owner's `productId` changes nothing. Authorisation lives in the action; this decides
 * nothing (`NOT_PERMITTED` → generic 404, SEC-236).
 */
export const dynamic = 'force-dynamic';

const PATHNAME = '/api/admin/media/mark-uploaded';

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

  const result = await markMediaUploadUploadedAction(body, adminActionRequest(request)).catch(
    () => null,
  );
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
