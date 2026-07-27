import { z } from 'zod';

import { adminAuthActions } from '../../../../../../actions/admin-auth';
import {
  ceremonyMethodNotFound,
  parseJsonBody,
  runAdminActionRoute,
} from '../../../../../../server/action-route';
import { PASSKEY_ASSERTION_FINISH_PATH } from '../../../../../../server/ceremony-paths';
import { genericAdminNotFound } from '../../../../../../server/not-found-response';
import { adminSessionSetCookieHeader } from '../../../../../../server/session';

/**
 * `POST /api/admin/passkey/assertion/finish` → `admin.assertPasskey`.
 *
 * **One field.** There is no `stepUp`, no `confirmed` and no `isAdmin` — a forged
 * `{"stepUp":true}` is not ignored so much as unrepresentable (AC-S5), and the assertion writes
 * NO `stepUpAt` entry whatever the caller sends (`SEC-231`).
 *
 * **`admin.stepUp` has no route here on purpose.** It is a tested server action; phase 32 wires
 * the prompt that calls it (§3).
 */
export const dynamic = 'force-dynamic';

const AssertPasskeySchema = z.object({ response: z.record(z.string(), z.unknown()) });

export async function POST(request: Request): Promise<Response> {
  const startedAt = Date.now();
  const input = await parseJsonBody(request, AssertPasskeySchema);
  if (input === null) return genericAdminNotFound(startedAt);

  return runAdminActionRoute(request, PASSKEY_ASSERTION_FINISH_PATH, async (actionRequest) => {
    const result = await adminAuthActions.assertPasskey(
      { response: input.response },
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
