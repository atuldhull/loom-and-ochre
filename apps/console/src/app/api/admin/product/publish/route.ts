import { publishProduct } from '../../../../../actions/product';
import { adminActionRequest } from '../../../../../actions/_guard';
import { ceremonyMethodNotFound } from '../../../../../server/action-route';
import { genericAdminNotFound } from '../../../../../server/not-found-response';
import { adminSecurityHeaders } from '../../../../../server/security-headers';

/**
 * `POST /api/admin/product/publish` → the EXISTING `product.publish` action (phase 35c).
 *
 * **NOT a new server action** — the PublishPanel's way in to `product.publish`, the SAME thin-route
 * pattern as `/api/admin/product/update`. The action re-runs `evaluatePublishGate` server-side
 * against FRESH DB state, refuses with the full `PUBLISH_GATE_FAILED` envelope (the Product stays
 * DRAFT), and this route hands that envelope back verbatim at 200 so the panel can render every
 * failure at once (ADM-003). Only the opaque `NOT_PERMITTED` becomes the generic 404 (SEC-236).
 */
export const dynamic = 'force-dynamic';

const PATHNAME = '/api/admin/product/publish';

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

  const result = await publishProduct(body, adminActionRequest(request)).catch(() => null);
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
