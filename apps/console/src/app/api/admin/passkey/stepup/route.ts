import { GUARDED_ACTION_CLASSES } from '@repo/core/authz';
import { z } from 'zod';

import { adminAuthActions } from '../../../../../actions/admin-auth';
import {
  ceremonyMethodNotFound,
  parseJsonBody,
  runAdminActionRoute,
} from '../../../../../server/action-route';
import { PASSKEY_STEPUP_PATH } from '../../../../../server/ceremony-paths';
import { genericAdminNotFound } from '../../../../../server/not-found-response';
import { adminSessionSetCookieHeader } from '../../../../../server/session';

/**
 * `POST /api/admin/passkey/stepup` → `admin.stepUp(actionClass)` (phase 31d §2.4; `SEC-231`,
 * `SEC-ADM-07`, `SEC-ADM-17`).
 *
 * 31c built and tested the action and deliberately left it routeless. 31d wires it for the two
 * buttons on `/settings/security` — **not a framework**; phase 32 owns the general prompt.
 *
 * **`actionClass` is validated against the closed vocabulary**, and the action writes exactly one
 * class. A caller asking for `PRICE` gets `PRICE` and nothing else: a fresh `PRICE` assertion
 * must not silently authorise a `CREDENTIAL` change, and that is why the field is on the wire at
 * all rather than inferred.
 */
export const dynamic = 'force-dynamic';

const StepUpSchema = z.object({
  actionClass: z.enum(GUARDED_ACTION_CLASSES),
  response: z.record(z.string(), z.unknown()),
});

export async function POST(request: Request): Promise<Response> {
  const startedAt = Date.now();
  const input = await parseJsonBody(request, StepUpSchema);
  if (input === null) return genericAdminNotFound(startedAt);

  return runAdminActionRoute(request, PASSKEY_STEPUP_PATH, async (actionRequest) => {
    const result = await adminAuthActions.stepUp(
      { actionClass: input.actionClass, response: input.response },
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
