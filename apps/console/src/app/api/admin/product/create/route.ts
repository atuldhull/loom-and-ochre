import { createProduct } from '../../../../../actions/product';
import { adminActionRequest } from '../../../../../actions/_guard';
import { ceremonyMethodNotFound } from '../../../../../server/action-route';
import { genericAdminNotFound } from '../../../../../server/not-found-response';
import { adminSecurityHeaders } from '../../../../../server/security-headers';

/**
 * `POST /api/admin/product/create` → the EXISTING `product.create` action (phase 35c; the
 * three-question start, ADM-004).
 *
 * **This is NOT a new server action.** It is the `/products/new` form's way in to `product.create`,
 * the same thin-route pattern as `/api/admin/product/update`. All authorisation lives inside the
 * action's gate (`catalogue.write`, default deny, server-side). `product.create` commits the DRAFT,
 * the hidden Default variant, the InventoryItem and — for ONE_OF_A_KIND — the Piece with its
 * system-issued `pieceCode`, all in one transaction with one `AuditLog` row.
 *
 * On success the action's `{ ok, entity }` is returned at 200 and the client redirects to
 * `/products/{entity.id}`. `MADE_TO_ORDER` / `PRE_ORDER` are refused HONESTLY by the action
 * (`AVAILABILITY_NOT_YET_CREATABLE` — their capacity / release-date panel is phase 36); that refusal
 * rides back at 200 so the form can show the message. The opaque `NOT_PERMITTED` becomes the generic
 * 404 (SEC-236).
 */
export const dynamic = 'force-dynamic';

const PATHNAME = '/api/admin/product/create';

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

  const result = await createProduct(body, adminActionRequest(request)).catch(() => null);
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
