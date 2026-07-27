import { z } from 'zod';

import { adminAuthActions } from '../../../../../actions/admin-auth';
import {
  ceremonyMethodNotFound,
  parseJsonBody,
  runAdminActionRoute,
} from '../../../../../server/action-route';
import { CREDENTIAL_REVOKE_PATH } from '../../../../../server/ceremony-paths';
import { genericAdminNotFound } from '../../../../../server/not-found-response';

/**
 * `POST /api/admin/credential/revoke` → `admin.revokeCredential` (phase 31d §2.2; AC-02.4).
 *
 * The endpoint is enumerable and that is fine (`SEC-227`): `curl`'d directly, with no button on
 * screen, it is refused by the same gate (`STEP_UP_REQUIRED` without a fresh `CREDENTIAL`
 * assertion) and by the same server-side last-passkey rule. **Hiding a button is not security.**
 */
export const dynamic = 'force-dynamic';

const RevokeSchema = z.object({ credentialId: z.string().min(1) });

export async function POST(request: Request): Promise<Response> {
  const startedAt = Date.now();
  const input = await parseJsonBody(request, RevokeSchema);
  if (input === null) return genericAdminNotFound(startedAt);

  return runAdminActionRoute(request, CREDENTIAL_REVOKE_PATH, async (actionRequest) => {
    await adminAuthActions.revokeCredential({ credentialId: input.credentialId }, actionRequest);
    return { body: {} };
  });
}

export const GET = ceremonyMethodNotFound;
export const HEAD = ceremonyMethodNotFound;
export const PUT = ceremonyMethodNotFound;
export const PATCH = ceremonyMethodNotFound;
export const DELETE = ceremonyMethodNotFound;
