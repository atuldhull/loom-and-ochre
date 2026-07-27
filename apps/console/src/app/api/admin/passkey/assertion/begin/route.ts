import { adminAuthActions } from '../../../../../../actions/admin-auth';
import { ceremonyMethodNotFound, runAdminActionRoute } from '../../../../../../server/action-route';
import { PASSKEY_ASSERTION_BEGIN_PATH } from '../../../../../../server/ceremony-paths';

/**
 * `POST /api/admin/passkey/assertion/begin` → `admin.beginAssertion`.
 *
 * This is where `SEC-ADM-04`'s **5 assertions / 5 min / account** is counted, fail-closed,
 * through phase 30's limiter. On a breach the action throws `ASSERTION_RATE_LIMITED` with the
 * instant the window ends, which is what `/signin` prints in "Try again after 14:20."
 */
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  return runAdminActionRoute(request, PASSKEY_ASSERTION_BEGIN_PATH, async (actionRequest) => ({
    body: await adminAuthActions.beginAssertion(actionRequest),
  }));
}

export const GET = ceremonyMethodNotFound;
export const HEAD = ceremonyMethodNotFound;
export const PUT = ceremonyMethodNotFound;
export const PATCH = ceremonyMethodNotFound;
export const DELETE = ceremonyMethodNotFound;
