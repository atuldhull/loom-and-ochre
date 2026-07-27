import { z } from 'zod';

import { adminRecoveryActions } from '../../../../../actions/admin-recovery';
import {
  ceremonyMethodNotFound,
  parseJsonBody,
  runAdminActionRoute,
} from '../../../../../server/action-route';
import { RECOVERY_REDEEM_PATH } from '../../../../../server/ceremony-paths';
import { genericAdminNotFound } from '../../../../../server/not-found-response';
import { adminSessionSetCookieHeader } from '../../../../../server/session';

/**
 * `POST /api/admin/recovery/redeem` → `admin.redeemRecoveryCode` (phase 31d §2.1, `SEC-218`).
 *
 * **ONE FIELD.** There is no `adminUserId`, no `isAdmin`, no `stepUp` — who is redeeming is read
 * from the session row the gate already resolved, and a forged claim is not so much ignored as
 * unrepresentable (AC-S5).
 *
 * The response re-issues `__Host-admin_session` with the token of the session that was just
 * minted. The pre-redemption token names a row that is now `revokedAt`, so it is dead on its very
 * next request — not at cookie expiry.
 */
export const dynamic = 'force-dynamic';

const RedeemSchema = z.object({ code: z.string().min(1).max(64) });

export async function POST(request: Request): Promise<Response> {
  const startedAt = Date.now();
  const input = await parseJsonBody(request, RedeemSchema);
  if (input === null) return genericAdminNotFound(startedAt);

  return runAdminActionRoute(request, RECOVERY_REDEEM_PATH, async (actionRequest) => {
    const result = await adminRecoveryActions.redeemRecoveryCode(
      { code: input.code },
      actionRequest,
    );
    return { body: {}, setCookie: adminSessionSetCookieHeader(result.rawToken) };
  });
}

export const GET = ceremonyMethodNotFound;
export const HEAD = ceremonyMethodNotFound;
export const PUT = ceremonyMethodNotFound;
export const PATCH = ceremonyMethodNotFound;
export const DELETE = ceremonyMethodNotFound;
