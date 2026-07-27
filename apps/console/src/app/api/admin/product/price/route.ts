import { updatePrice } from '../../../../../actions/price';
import { adminActionRequest } from '../../../../../actions/_guard';
import { ceremonyMethodNotFound } from '../../../../../server/action-route';
import { genericAdminNotFound } from '../../../../../server/not-found-response';
import { adminSecurityHeaders } from '../../../../../server/security-headers';

/**
 * `POST /api/admin/product/price` → the EXISTING guarded `product.updatePrice` action (phase 33c).
 *
 * **This is the ONLY price write path there is, and this route re-implements NONE of it.** The
 * action verifies + burns the intent token minted by `product.previewPriceChange`, recomputes the
 * guard verdict server-side under a row lock, demands a fresh `PRICE` step-up + a retype + a reason,
 * writes the ONE `AuditLog` row and the ONE `PRICE_CHANGE` alert, and refuses `<= 0`. Its envelope
 * (including `STEP_UP_REQUIRED`, `PRICE_CONFIRMATION_INVALID`, `PRICE_RETYPE_MISMATCH`,
 * `STALE_VERSION`) rides back verbatim at 200 so the PricePanel can render phase 33's flow. Only the
 * opaque `NOT_PERMITTED` becomes the generic 404.
 */
export const dynamic = 'force-dynamic';

const PATHNAME = '/api/admin/product/price';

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

  const result = await updatePrice(body, adminActionRequest(request)).catch(() => null);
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
