import { z } from 'zod';

import { adminSessionActions } from '../../../../../actions/admin-session';
import {
  ceremonyMethodNotFound,
  parseJsonBody,
  runAdminActionRoute,
} from '../../../../../server/action-route';
import { SESSION_REVOKE_PATH } from '../../../../../server/ceremony-paths';
import { genericAdminNotFound } from '../../../../../server/not-found-response';

/**
 * `POST /api/admin/session/revoke` → `session.revoke` (phase 31d §2.4; `SEC-230`, `FR-ADMIN-031`).
 *
 * 31b built and tested the action; this is the UI's way in and nothing more. Ownership — "that
 * session is not yours" — is checked inside the action, against the database, and answers with
 * the same opaque nothing every other refusal does.
 *
 * **Revocation carries no `guarded` class on purpose**: demanding a fresh passkey assertion
 * before you may kill a stolen session is exactly backwards.
 */
export const dynamic = 'force-dynamic';

const RevokeSchema = z.object({ sessionId: z.string().min(1) });

export async function POST(request: Request): Promise<Response> {
  const startedAt = Date.now();
  const input = await parseJsonBody(request, RevokeSchema);
  if (input === null) return genericAdminNotFound(startedAt);

  return runAdminActionRoute(request, SESSION_REVOKE_PATH, async (actionRequest) => {
    await adminSessionActions.revoke(input.sessionId, actionRequest);
    return { body: {} };
  });
}

export const GET = ceremonyMethodNotFound;
export const HEAD = ceremonyMethodNotFound;
export const PUT = ceremonyMethodNotFound;
export const PATCH = ceremonyMethodNotFound;
export const DELETE = ceremonyMethodNotFound;
