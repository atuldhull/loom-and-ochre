import { adminAuthActions } from '../../../../../../actions/admin-auth';
import { ceremonyMethodNotFound, runAdminActionRoute } from '../../../../../../server/action-route';
import { PASSKEY_REGISTRATION_BEGIN_PATH } from '../../../../../../server/ceremony-paths';

/**
 * `POST /api/admin/passkey/registration/begin` → `admin.beginPasskeyRegistration`.
 *
 * Mints the creation options and stores the challenge SERVER-SIDE. The challenge in the response
 * is the copy the browser hands to the authenticator; the authoritative one lives on the
 * `Session` row and is single-use (§2.1).
 */
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  return runAdminActionRoute(request, PASSKEY_REGISTRATION_BEGIN_PATH, async (actionRequest) => ({
    body: await adminAuthActions.beginPasskeyRegistration(actionRequest),
  }));
}

export const GET = ceremonyMethodNotFound;
export const HEAD = ceremonyMethodNotFound;
export const PUT = ceremonyMethodNotFound;
export const PATCH = ceremonyMethodNotFound;
export const DELETE = ceremonyMethodNotFound;
