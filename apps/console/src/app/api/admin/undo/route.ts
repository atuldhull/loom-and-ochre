import { z } from 'zod';

import { undoAction } from '../../../../actions/audit';
import { adminActionRequest } from '../../../../actions/_guard';
import { parseJsonBody, ceremonyMethodNotFound } from '../../../../server/action-route';
import { ADMIN_UNDO_PATH } from '../../../../server/ceremony-paths';
import { genericAdminNotFound } from '../../../../server/not-found-response';
import { adminSecurityHeaders } from '../../../../server/security-headers';

/**
 * `POST /api/admin/undo` → the EXISTING `audit.undo` action (phase 34c §2.6; phase 32e built it).
 *
 * **This is not a new server action** — it is the UI's way in to `audit.undo`, the SAME thin-route
 * pattern `session/revoke` uses. All authorisation lives inside the action's own gate: it re-reads
 * the session, checks the INHERITED capability and the INHERITED step-up class, and writes exactly
 * one new append-only row carrying `undoesAuditId` — or refuses BEFORE any write (SM-03, ADM-003).
 *
 * `undoAction` RETURNS its refusals as `{ ok: false, code }` (32c's result vocabulary). The opaque
 * `NOT_PERMITTED` — and any unexpected throw — becomes the generic 404 every denial on this origin
 * is (no oracle, SEC-236, on the same timing floor); an owner-actionable code becomes a 400
 * carrying that code, so the button can say what happened to the owner and to nobody else.
 */
export const dynamic = 'force-dynamic';

const UndoBodySchema = z
  .object({ auditId: z.string().min(1), idempotencyKey: z.string().min(1) })
  .strict();

function jsonHeaders(): Record<string, string> {
  return {
    ...adminSecurityHeaders({ pathname: ADMIN_UNDO_PATH, nonce: null }),
    'content-type': 'application/json; charset=utf-8',
  };
}

export async function POST(request: Request): Promise<Response> {
  const startedAt = Date.now();
  const input = await parseJsonBody(request, UndoBodySchema);
  if (input === null) return genericAdminNotFound(startedAt);

  const result = await undoAction(input, adminActionRequest(request)).catch(() => null);
  // An unexpected throw, or the opaque denial, is indistinguishable from "no such route".
  if (result === null || (!result.ok && result.code === 'NOT_PERMITTED')) {
    return genericAdminNotFound(startedAt);
  }

  if (result.ok) {
    return new Response(JSON.stringify({ ok: true, auditId: result.auditId }), {
      status: 200,
      headers: jsonHeaders(),
    });
  }

  return new Response(JSON.stringify({ error: result.code }), { status: 400, headers: jsonHeaders() });
}

export const GET = ceremonyMethodNotFound;
export const HEAD = ceremonyMethodNotFound;
export const PUT = ceremonyMethodNotFound;
export const PATCH = ceremonyMethodNotFound;
export const DELETE = ceremonyMethodNotFound;
