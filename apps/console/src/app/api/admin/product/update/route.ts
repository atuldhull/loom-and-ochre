import { updateProduct } from '../../../../../actions/product';
import { adminActionRequest } from '../../../../../actions/_guard';
import { ceremonyMethodNotFound } from '../../../../../server/action-route';
import { genericAdminNotFound } from '../../../../../server/not-found-response';
import { adminSecurityHeaders } from '../../../../../server/security-headers';

/**
 * `POST /api/admin/product/update` → the EXISTING `product.update` action (phase 35c; catalogue
 * text, versioned, NOT guarded, writes ONE `AuditLog` row).
 *
 * **This is NOT a new server action** (35f invents none). It is the product editor's way in to
 * `product.update`, the SAME thin-route pattern `/api/admin/undo` and the 34d harness use. All
 * authorisation lives inside the action's own gate (`defineAction` → `assertAdminAction`): it
 * re-reads the session server-side, checks `catalogue.write`, checks the `expectedVersion`, and
 * refuses a forged payload/version/id BEFORE any write (SM-03, ADM-003). This route decides nothing.
 *
 * The action's `{ ok, entity, auditId }` / `STALE_VERSION` envelope is returned verbatim at 200 so
 * `<ConsoleForm>` can drive the whole no-autosave / conflict flow against real rows. The one
 * exception is the opaque `NOT_PERMITTED`, which — like every denial on this origin — becomes the
 * generic 404, leaking nothing about which gate refused (SEC-236).
 */
export const dynamic = 'force-dynamic';

const PATHNAME = '/api/admin/product/update';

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

  // The action's OWN strict Zod schema validates every field; a forged extra key is rejected there.
  const result = await updateProduct(body, adminActionRequest(request)).catch(() => null);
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
