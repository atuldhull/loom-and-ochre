import { previewPriceChange } from '../../../../../../actions/product';
import { adminActionRequest } from '../../../../../../actions/_guard';
import { ceremonyMethodNotFound } from '../../../../../../server/action-route';
import { genericAdminNotFound } from '../../../../../../server/not-found-response';
import { adminSecurityHeaders } from '../../../../../../server/security-headers';

/**
 * `POST /api/admin/product/price/preview` → the EXISTING `product.previewPriceChange` READ (phase
 * 33b — a `defineQuery`, not a mutation: it writes NO row and NO `AuditLog` entry). It runs the
 * guard server-side, refuses `<= 0` / unchanged / unpriced, and mints the single-use 5-minute intent
 * token the PricePanel must present to `product.updatePrice`. NOT a new action — the panel's way in.
 *
 * `defineQuery` returns `{ ok, data }` / `{ ok: false, code }`; the whole `QueryResult` rides back
 * verbatim at 200 so the panel sees the verdict + token. The opaque `NOT_PERMITTED` becomes the 404.
 */
export const dynamic = 'force-dynamic';

const PATHNAME = '/api/admin/product/price/preview';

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

  const result = await previewPriceChange(body, adminActionRequest(request)).catch(() => null);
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
