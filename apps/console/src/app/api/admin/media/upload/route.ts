import { uploadMedia } from '../../../../../actions/media';
import { adminActionRequest } from '../../../../../actions/_guard';
import { ceremonyMethodNotFound } from '../../../../../server/action-route';
import { genericAdminNotFound } from '../../../../../server/not-found-response';
import { adminSecurityHeaders } from '../../../../../server/security-headers';

/**
 * `POST /api/admin/media/upload` → the EXISTING `media.upload` action (phase 35e §2.2) — **the ONLY
 * path that inserts a `Media` row**. NOT a new action; the AltTextPanel's thin way in. The action
 * validates the alt text IN THE ACTION (`validateAltText`, against the live title, the stored
 * filename and the Cloudinary public id) and refuses a bad one with NO `Media` row and the honest
 * rejection copy — which rides back at 200 so the panel can name the photograph by position. Only
 * the opaque `NOT_PERMITTED` becomes the generic 404 (SEC-236).
 */
export const dynamic = 'force-dynamic';

const PATHNAME = '/api/admin/media/upload';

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

  const result = await uploadMedia(body, adminActionRequest(request)).catch(() => null);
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
