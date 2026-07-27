import { adminSessionActions } from '../../../../../actions/admin-session';
import { ceremonyMethodNotFound, runAdminActionRoute } from '../../../../../server/action-route';
import { SESSION_REVOKE_ALL_PATH } from '../../../../../server/ceremony-paths';
import { adminSessionClearCookieHeader } from '../../../../../server/session';

/**
 * `POST /api/admin/session/revoke-all` → `session.revokeAll` — **"Sign out everywhere"**
 * (phase 31d §2.4; `FR-ADMIN-031`, `SEC-230`).
 *
 * It kills the caller's own session too, deliberately: the stolen thing may be the laptop, and an
 * "everywhere" that quietly excluded the device in your hand would be a lie on a security screen.
 * So the response also clears the cookie — the row is dead either way, but leaving a dead cookie
 * in the browser would make the next page load look like a bug rather than a sign-out.
 */
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  return runAdminActionRoute(request, SESSION_REVOKE_ALL_PATH, async (actionRequest) => {
    await adminSessionActions.revokeAll(actionRequest);
    return { body: {}, setCookie: adminSessionClearCookieHeader() };
  });
}

export const GET = ceremonyMethodNotFound;
export const HEAD = ceremonyMethodNotFound;
export const PUT = ceremonyMethodNotFound;
export const PATCH = ceremonyMethodNotFound;
export const DELETE = ceremonyMethodNotFound;
