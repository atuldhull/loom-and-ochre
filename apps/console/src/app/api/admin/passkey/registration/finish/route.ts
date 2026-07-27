import { z } from 'zod';

import { adminAuthActions } from '../../../../../../actions/admin-auth';
import {
  ceremonyMethodNotFound,
  parseJsonBody,
  runAdminActionRoute,
} from '../../../../../../server/action-route';
import { PASSKEY_REGISTRATION_FINISH_PATH } from '../../../../../../server/ceremony-paths';
import { genericAdminNotFound } from '../../../../../../server/not-found-response';
import { adminSessionSetCookieHeader } from '../../../../../../server/session';

/**
 * `POST /api/admin/passkey/registration/finish` → `admin.registerPasskey`.
 *
 * **The schema is the trust boundary** (`_context.md` §6 rule 12). It has three fields and none
 * of them is `isAdmin`, `role`, `mode` or `stepUp` (AC-S5). `allowDuplicateAuthenticator` is
 * `PAGE-ADM-02`'s `Add it anyway` — a SAFETY confirmation, which can make a warned-about action
 * proceed and can never make a denied one succeed.
 */
export const dynamic = 'force-dynamic';

/** 60 characters is a device name, not an essay. Trimmed; an empty label is honestly `null`. */
const DEVICE_LABEL_MAX = 60;

const RegisterPasskeySchema = z.object({
  response: z.record(z.string(), z.unknown()),
  deviceLabel: z.string().trim().max(DEVICE_LABEL_MAX).nullable().default(null),
  allowDuplicateAuthenticator: z.boolean().default(false),
});

export async function POST(request: Request): Promise<Response> {
  const startedAt = Date.now();
  const input = await parseJsonBody(request, RegisterPasskeySchema);
  if (input === null) return genericAdminNotFound(startedAt);

  return runAdminActionRoute(request, PASSKEY_REGISTRATION_FINISH_PATH, async (actionRequest) => {
    const result = await adminAuthActions.registerPasskey(
      {
        response: input.response,
        deviceLabel: input.deviceLabel === '' ? null : input.deviceLabel,
        allowDuplicateAuthenticator: input.allowDuplicateAuthenticator,
      },
      actionRequest,
    );
    // SEC-230: the privilege changed, so the bearer token did. The browser must be handed the
    // new one in the same response or her next request is unauthenticated.
    return { body: {}, setCookie: adminSessionSetCookieHeader(result.rawToken) };
  });
}

export const GET = ceremonyMethodNotFound;
export const HEAD = ceremonyMethodNotFound;
export const PUT = ceremonyMethodNotFound;
export const PATCH = ceremonyMethodNotFound;
export const DELETE = ceremonyMethodNotFound;
