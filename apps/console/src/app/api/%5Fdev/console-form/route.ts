import { updateProduct } from '../../../../actions/product';
import { adminActionRequest } from '../../../../actions/_guard';
import { isConsoleFormHarnessEnabled } from '../../../../env';
import { ceremonyMethodNotFound } from '../../../../server/action-route';
import { genericAdminNotFound } from '../../../../server/not-found-response';
import { adminSecurityHeaders } from '../../../../server/security-headers';

/**
 * `POST /api/_dev/console-form` → the EXISTING `product.update` action (phase 34d §2.5).
 *
 * **This is NOT a new server action.** It is the dev-only harness's way in to `product.update`
 * (registered in phase 32c: versioned, NOT guarded, writes one real `AuditLog` row) — the SAME
 * thin-route pattern `/api/admin/undo` uses. It invents no action, registers nothing, and stubs
 * NOTHING server-side: all authorisation lives inside the action's own gate (`defineAction`), which
 * re-reads the session, checks the capability and the version, and refuses a forged payload,
 * `expectedVersion` or id BEFORE any write (SM-03).
 *
 * **Dev-only** (AC-6): in production this route is the generic 404, exactly as if it did not exist.
 *
 * It returns the action's `{ ok, entity, auditId }` (or the `STALE_VERSION` refusal) envelope
 * verbatim, so the form can drive the whole no-autosave / conflict flow against real rows. The one
 * exception is the opaque `NOT_PERMITTED`, which — like every denial on this origin — becomes the
 * generic 404, leaking nothing about which gate refused (SEC-236).
 */
export const dynamic = 'force-dynamic';

const PATHNAME = '/api/_dev/console-form';

function jsonHeaders(): Record<string, string> {
  return {
    ...adminSecurityHeaders({ pathname: PATHNAME, nonce: null }),
    'content-type': 'application/json; charset=utf-8',
  };
}

export async function POST(request: Request): Promise<Response> {
  const startedAt = Date.now();

  // The harness does not exist in production — no route, no oracle (AC-6).
  if (!isConsoleFormHarnessEnabled()) return genericAdminNotFound(startedAt);

  const body: unknown = await request.json().catch(() => null);
  if (body === null || typeof body !== 'object') return genericAdminNotFound(startedAt);

  // The action's OWN strict schema validates every field (`.strict()` rejects a forged extra key);
  // this route decides nothing. The opaque denial is indistinguishable from "no such route".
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
