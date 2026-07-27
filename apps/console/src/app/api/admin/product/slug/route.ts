import { updateSlug } from '../../../../../actions/product';
import { adminActionRequest } from '../../../../../actions/_guard';
import { ceremonyMethodNotFound } from '../../../../../server/action-route';
import { genericAdminNotFound } from '../../../../../server/not-found-response';
import { adminSecurityHeaders } from '../../../../../server/security-headers';

/**
 * `POST /api/admin/product/slug` → the EXISTING guarded `product.updateSlug` action (phase 35d).
 *
 * NOT a new server action — the SeoPanel's way in. The action is `guarded` with a `SETTINGS`
 * step-up class and a required reason; when the step-up is stale it answers `STEP_UP_REQUIRED`,
 * which rides back verbatim at 200 so the panel can prompt for a fresh passkey and retry. It writes
 * the phase-15d `Redirect` row in the same transaction; `SLUG_TAKEN` / `REDIRECT_LOOP` also ride
 * back verbatim. Only the opaque `NOT_PERMITTED` becomes the generic 404 (SEC-236).
 */
export const dynamic = 'force-dynamic';

const PATHNAME = '/api/admin/product/slug';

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

  const result = await updateSlug(body, adminActionRequest(request)).catch(() => null);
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
