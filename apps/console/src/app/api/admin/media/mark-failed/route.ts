import { markMediaUploadFailedAction } from '../../../../../actions/media';
import { adminActionRequest } from '../../../../../actions/_guard';
import { ceremonyMethodNotFound } from '../../../../../server/action-route';
import { genericAdminNotFound } from '../../../../../server/not-found-response';
import { adminSecurityHeaders } from '../../../../../server/security-headers';

/**
 * `POST /api/admin/media/mark-failed` → the EXISTING `mediaUpload.markFailed` action (phase 35e
 * §2.3). NOT a new action — the thin queue transport only. A FAILED row is retryable and is NEVER
 * cleared (the file stays in the queue). Authorisation lives in the action; `NOT_PERMITTED` becomes
 * the generic 404 (SEC-236).
 */
export const dynamic = 'force-dynamic';

const PATHNAME = '/api/admin/media/mark-failed';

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

  const result = await markMediaUploadFailedAction(body, adminActionRequest(request)).catch(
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
